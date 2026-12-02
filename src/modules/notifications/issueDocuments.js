// src/modules/notifications/issueDocuments.js
// What the system produces at each status (API.md "Generated documents", "Notifications and the status hook").
// onStatusChange calls issueFor(); the citizen's email then carries the PDFs as attachments.
//
//   SUBMITTED              GS1 (signed by the applicant if they sent the declaration) + GS2 "Submission received"
//   REVERTED               GS2 "Application returned for changes"
//   REJECTED               refunds a paid payment (A3) + GS2 "Application not approved"
//   APPROVED_FOR_PAYMENT   invoice (INV-) + decision letter signed by the admin; then -> PENDING_PAYMENT (system move)
//   PENDING_PAYMENT        GS2 "Payment required" (email: GS2 + invoice + decision letter)
//   PAYMENT_PAID           receipt (RCP-)
//   APPROVED_FOR_ISSUANCE  GS3 (CRT-, 128-bit verification code, QR) + letter, both signed by the admin, and the
//                          certificate row; then -> PERMIT_ISSUED (system move)
//   PERMIT_ISSUED          GS2 "Permit issued" (email: GS2 + GS3 + letter)
//
// Everything goes through ctx.db (the Prisma client, or a transaction client in tests) and ctx.changeStatus,
// so tests can run it inside a transaction and roll it all back. Returns { attachments, next }: `next` is the
// system move, which the hook runs last. The hook runs each status in one transaction (all or nothing), and
// the two steps with a system move are safe to run again (scripts/retry-stuck.js): no second invoice,
// letter or certificate.
const crypto = require('crypto');
const fs = require('fs/promises');
const { nextNumber } = require('../../utils/counters');
const storage = require('../documents/storage');
const { saveGenerated, sign } = require('../documents/generated');
const { buildGs1 } = require('../documents/pdf/gs1');
const { buildGs2 } = require('../documents/pdf/gs2');
const { buildGs3 } = require('../documents/pdf/gs3');
const { buildLetter } = require('../documents/pdf/letter');
const { buildInvoice, buildReceipt } = require('../documents/pdf/paymentDocs');
const { validityFor } = require('../certificates/validity');
const { createInvoice } = require('../payments/payments.service');

// The letter that goes with each service's GS3
const LETTER_FOR_SERVICE = {
  'artist-registration': 'ARTIST_CERTIFICATE',
  'event-permit': 'EVENT_PERMIT',
  'arts-grant': 'GRANT_AWARD',
};

// A few answers printed on the GS3 under "Service details"
function gs3Details(slug, fd = {}) {
  if (slug === 'artist-registration') return [['Stage or group name', fd.stageName || fd.groupName], ['Art form', fd.artForm]];
  if (slug === 'event-permit') return [['Event', fd.eventName], ['Venue', [fd.venueName, fd.district].filter(Boolean).join(', ')]];
  if (slug === 'arts-grant') return [['Project', fd.projectTitle]];
  return [];
}

// Everything the documents need about one application
function load(db, id) {
  return db.application.findUnique({
    where: { id },
    select: {
      id: true, userId: true, referenceNo: true, status: true, formData: true, feeAmount: true,
      submittedAt: true, createdAt: true,
      user: { select: { id: true, name: true, email: true, phone: true } },
      service: { select: { slug: true, name: true, formSchema: true } },
      documents: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      payments: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
      certificate: true,
    },
  });
}

// Renders nothing itself: saves a ready PDF and returns it as an email attachment too
async function keep(ctx, app, kind, fileName, buffer) {
  const document = await saveGenerated(ctx.db, { application: app, kind, fileName, buffer });
  ctx.savedFiles?.push(document.filePath); // so the hook can delete them if the transaction rolls back
  return { document, buffer, attachment: { filename: fileName, content: buffer, contentType: 'application/pdf' } };
}

// An already saved document of this kind (the newest), as an email attachment
async function attachExisting(app, kind) {
  const doc = [...app.documents].reverse().find((d) => d.kind === kind);
  if (!doc) return null;
  return { filename: doc.originalName, content: await fs.readFile(storage.resolve(doc.filePath)), contentType: doc.mimeType };
}

const base = (app, now) => ({
  referenceNo: app.referenceNo,
  serviceName: app.service.name,
  citizenName: app.user.name,
  noticeDate: now,
});

async function gs2(ctx, app, notice, data, name) {
  const buffer = await buildGs2(notice, { ...base(app, ctx.now), ...data });
  return keep(ctx, app, 'GS2', `GS2-${name}-${app.referenceNo}.pdf`, buffer);
}

const ACTIONS = {
  async SUBMITTED(ctx, app) {
    const uploads = app.documents.filter((d) => d.kind === 'UPLOAD');
    const d = ctx.extra?.declaration;
    const declared = d && d.agreed === true && typeof d.typedName === 'string' && d.typedName.trim() !== '';

    // The grant relies on an approved artist registration (D9): Annex C shows it with its certificate
    let requiredRegistration = null;
    if (app.service.slug === 'arts-grant') {
      const reg = await ctx.db.application.findFirst({
        where: { userId: app.userId, status: { in: ['APPROVED_FOR_ISSUANCE', 'PERMIT_ISSUED'] }, service: { slug: 'artist-registration' } },
        orderBy: { createdAt: 'desc' },
        select: { referenceNo: true, certificate: { select: { certificateNo: true, validFrom: true, validTo: true } } },
      });
      if (reg) requiredRegistration = { referenceNo: reg.referenceNo, ...reg.certificate };
    }

    const gs1Buffer = await buildGs1({
      referenceNo: app.referenceNo, submittedAt: app.submittedAt || app.createdAt, serviceName: app.service.name,
      applicant: { name: app.user.name, email: app.user.email, phone: app.user.phone },
      formSchema: app.service.formSchema, formData: app.formData, documents: uploads, requiredRegistration,
      declaration: declared ? { typedName: d.typedName.trim(), agreed: true, signedAt: ctx.now } : undefined,
    });
    const gs1 = await keep(ctx, app, 'GS1', `GS1-${app.referenceNo}.pdf`, gs1Buffer);
    if (declared) {
      await sign(ctx.db, {
        application: app, document: gs1.document, buffer: gs1.buffer, kind: 'APPLICANT_DECLARATION',
        signer: { id: ctx.actor.id, name: ctx.actor.name || app.user.name, role: ctx.actor.role || 'CITIZEN' },
        typedName: d.typedName.trim(), reason: app.referenceNo, signedAt: ctx.now,
      });
    }

    const notice = await gs2(ctx, app, 'SUBMISSION_RECEIVED', {
      submittedAt: app.submittedAt || app.createdAt,
      documents: ['GS1 Application form', ...uploads.map((u) => u.originalName)],
    }, 'submission-received');
    return { attachments: [notice.attachment] };
  },

  async REVERTED(ctx, app) {
    const notice = await gs2(ctx, app, 'REVERTED', { comment: ctx.comment }, 'returned');
    return { attachments: [notice.attachment] };
  },

  async REJECTED(ctx, app) {
    // A3: a rejection after payment refunds it
    const paid = app.payments.find((p) => p.status === 'PAID');
    if (paid) {
      await ctx.db.payment.updateMany({ where: { applicationId: app.id, status: 'PAID' }, data: { status: 'REFUNDED', refundedAt: ctx.now } });
    }
    const notice = await gs2(ctx, app, 'REJECTED', { comment: ctx.comment, refunded: Boolean(paid), amount: paid ? String(paid.amount) : undefined }, 'not-approved');
    return { attachments: [notice.attachment] };
  },

  async APPROVED_FOR_PAYMENT(ctx, app) {
    // The system moves it on; the history names the person whose approval triggered it (#64)
    const next = () => ctx.changeStatus(app.id, 'PENDING_PAYMENT', { ...ctx.systemActor, id: ctx.actor.id });

    const invoice = await createInvoice(app.id, ctx.db); // idempotent: one PENDING invoice per application
    // Already made (a retry after the system move failed): never a second letter or invoice PDF
    if (app.documents.some((d) => d.kind === 'INVOICE' && d.originalName === `Invoice-${invoice.invoiceNo}.pdf`)) {
      return { attachments: [], next };
    }
    const signature = { signerName: ctx.actor.name, role: ctx.actor.role, signedAt: ctx.now };

    const letterBuffer = await buildLetter('DECISION_PAYMENT', {
      ...base(app, ctx.now), letterDate: ctx.now, amount: invoice.amount, invoiceNo: invoice.invoiceNo, signature,
    });
    const letter = await keep(ctx, app, 'LETTER', `Decision-letter-${app.referenceNo}.pdf`, letterBuffer);
    await sign(ctx.db, {
      application: app, document: letter.document, buffer: letter.buffer, kind: 'OFFICIAL',
      signer: ctx.actor, reason: app.referenceNo, signedAt: ctx.now,
    });

    const invoiceBuffer = await buildInvoice({ ...base(app, ctx.now), invoiceNo: invoice.invoiceNo, amount: invoice.amount, issuedAt: ctx.now });
    await keep(ctx, app, 'INVOICE', `Invoice-${invoice.invoiceNo}.pdf`, invoiceBuffer);

    return { attachments: [], next };
  },

  async PENDING_PAYMENT(ctx, app) {
    const invoice = app.payments.find((p) => p.status === 'PENDING');
    const notice = await gs2(ctx, app, 'PAYMENT_REQUIRED', {
      invoiceNo: invoice?.invoiceNo, amount: invoice ? String(invoice.amount) : undefined,
      documents: ['Decision letter', `Invoice ${invoice?.invoiceNo || ''}`.trim()],
    }, 'payment-required');
    const extras = (await Promise.all([attachExisting(app, 'INVOICE'), attachExisting(app, 'LETTER')])).filter(Boolean);
    return { attachments: [notice.attachment, ...extras] };
  },

  async PAYMENT_PAID(ctx, app) {
    const p = app.payments.find((x) => x.status === 'PAID');
    if (!p) return { attachments: [] };
    const buffer = await buildReceipt({
      ...base(app, ctx.now), receiptNo: p.receiptNo, invoiceNo: p.invoiceNo, amount: String(p.amount),
      method: p.method, providerReference: p.providerReference, paidAt: p.paidAt,
    });
    const receipt = await keep(ctx, app, 'RECEIPT', `Receipt-${p.receiptNo}.pdf`, buffer);
    return { attachments: [receipt.attachment] };
  },

  async APPROVED_FOR_ISSUANCE(ctx, app) {
    const next = () => ctx.changeStatus(app.id, 'PERMIT_ISSUED', { ...ctx.systemActor, id: ctx.actor.id });
    if (app.certificate) return { attachments: [], next }; // already issued: never a second certificate (D13)

    const slug = app.service.slug;
    const { validFrom, validTo } = validityFor(slug, app.formData, ctx.now);
    const certificateNo = await nextNumber('CRT', ctx.db);
    const verificationCode = crypto.randomBytes(16).toString('base64url'); // 128 random bits (security check G5)
    const signature = { signerName: ctx.actor.name, role: ctx.actor.role, signedAt: ctx.now };
    const fd = app.formData || {};

    const gs3Buffer = await buildGs3({
      certificateNo, verificationCode, holderName: app.user.name, serviceName: app.service.name,
      referenceNo: app.referenceNo, issuedAt: ctx.now, validFrom, validTo, details: gs3Details(slug, fd), signature,
    });
    const gs3 = await keep(ctx, app, 'GS3', `GS3-${certificateNo}.pdf`, gs3Buffer);
    await sign(ctx.db, {
      application: app, document: gs3.document, buffer: gs3.buffer, kind: 'OFFICIAL',
      signer: ctx.actor, reason: certificateNo, signedAt: ctx.now,
    });
    await ctx.db.certificate.create({
      data: { applicationId: app.id, documentId: gs3.document.id, certificateNo, verificationCode, issuedAt: ctx.now, validFrom, validTo },
    });

    const letterBuffer = await buildLetter(LETTER_FOR_SERVICE[slug], {
      ...base(app, ctx.now), letterDate: ctx.now, certificateNo, validFrom, validTo,
      eventName: fd.eventName, grantAmount: fd.amountRequested, signature,
    });
    const letter = await keep(ctx, app, 'LETTER', `Letter-${certificateNo}.pdf`, letterBuffer);
    await sign(ctx.db, {
      application: app, document: letter.document, buffer: letter.buffer, kind: 'OFFICIAL',
      signer: ctx.actor, reason: certificateNo, signedAt: ctx.now,
    });

    return { attachments: [], next };
  },

  async PERMIT_ISSUED(ctx, app) {
    const c = app.certificate;
    const notice = await gs2(ctx, app, 'PERMIT_ISSUED', {
      certificateNo: c?.certificateNo, validFrom: c?.validFrom, validTo: c?.validTo,
      documents: ['GS3 Authorisation document', 'Letter'],
    }, 'permit-issued');
    const extras = (await Promise.all([attachExisting(app, 'GS3'), attachExisting(app, 'LETTER')])).filter(Boolean);
    return { attachments: [notice.attachment, ...extras] };
  },
};

// ctx: { db, applicationId, actor, comment, extra, now, changeStatus, systemActor }
async function issueFor(to, ctx) {
  const action = ACTIONS[to];
  if (!action) return { attachments: [] };
  const app = await load(ctx.db, ctx.applicationId);
  if (!app) return { attachments: [] };
  return action(ctx, app);
}

module.exports = { issueFor, STATUSES_WITH_DOCUMENTS: Object.keys(ACTIONS), LETTER_FOR_SERVICE };
