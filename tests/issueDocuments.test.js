// What the status hook produces at each status (src/modules/notifications/issueDocuments.js).
// Needs the Docker database running and seeded. Files go to a temporary folder.
// Signatures are append-only (migration 8) and can never be deleted, so every test runs inside a
// transaction that is rolled back at the end: nothing it creates stays in the database.
require('dotenv').config({ quiet: true });

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-issue-test-'));
process.env.UPLOAD_DIR = tempDir;

const prisma = require('../src/config/db');
const { issueFor, STATUSES_WITH_DOCUMENTS } = require('../src/modules/notifications/issueDocuments');
const { sha256 } = require('../src/modules/documents/generated');

const SYSTEM_ACTOR = Object.freeze({ id: null, name: 'System', role: 'SYSTEM' });
const NOW = new Date('2026-12-02T08:00:00Z');

let citizenUser, adminUser, services;

beforeAll(async () => {
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  adminUser = await prisma.user.findUnique({ where: { email: 'admin@mca.test' } });
  services = Object.fromEntries((await prisma.service.findMany()).map((s) => [s.slug, s]));
});

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

// Runs fn(tx) and then rolls everything back. Returns what fn returned.
class Rollback extends Error {}
async function inRollback(fn) {
  let result;
  await expect(prisma.$transaction(async (tx) => {
    result = await fn(tx);
    throw new Rollback();
  }, { timeout: 60000, maxWait: 10000 })).rejects.toBeInstanceOf(Rollback);
  return result;
}

const admin = () => ({ id: adminUser.id, name: adminUser.name, role: 'ADMIN' });
const citizen = () => ({ id: citizenUser.id, name: citizenUser.name, role: 'CITIZEN' });

async function makeApplication(tx, slug, { status = 'UNDER_REVIEW', formData = {}, feeAmount } = {}) {
  const service = services[slug];
  return tx.application.create({
    data: {
      referenceNo: `JEST-ISSUE-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      userId: citizenUser.id, serviceId: service.id, formData, status,
      feeAmount: feeAmount !== undefined ? feeAmount : service.fee, submittedAt: NOW,
    },
  });
}

const ctxFor = (tx, application, extra = {}) => ({
  db: tx, applicationId: application.id, actor: admin(), comment: null, extra: {}, now: NOW,
  changeStatus: jest.fn().mockResolvedValue(undefined), systemActor: SYSTEM_ACTOR, ...extra,
});

const isPdf = (buffer) => buffer.subarray(0, 5).toString() === '%PDF-';
const fileOf = (doc) => fs.readFileSync(path.join(tempDir, doc.filePath));

const EVENT = { eventName: 'Jest Jazz Night', venueName: 'Test Hall', district: 'Lusaka', startDate: '2027-01-10', startTime: '18:00', endDate: '2027-01-10', endTime: '23:00' };

test('statuses with nothing to produce return no attachments and no system move', async () => {
  expect(STATUSES_WITH_DOCUMENTS).not.toContain('UNDER_REVIEW');
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit');
    expect(await issueFor('UNDER_REVIEW', ctxFor(tx, application))).toEqual({ attachments: [] });
    expect(await issueFor('SUBMITTED', ctxFor(tx, { id: 999999999 }))).toEqual({ attachments: [] }); // unknown application
  });
});

test('SUBMITTED: GS1 signed by the applicant (fingerprint of the saved bytes) + GS2 attached', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'SUBMITTED', formData: EVENT });
    const ctx = ctxFor(tx, application, { actor: citizen(), extra: { declaration: { typedName: '  Test Citizen ', agreed: true } } });

    const out = await issueFor('SUBMITTED', ctx);

    const docs = await tx.document.findMany({ where: { applicationId: application.id }, orderBy: { id: 'asc' } });
    expect(docs.map((d) => d.kind)).toEqual(['GS1', 'GS2']);
    expect(docs.every((d) => d.userId === citizenUser.id && d.filePath.startsWith('generated/') && d.mimeType === 'application/pdf')).toBe(true);
    expect(isPdf(fileOf(docs[0]))).toBe(true);

    const [signature] = await tx.signature.findMany({ where: { applicationId: application.id } });
    expect(signature).toMatchObject({ kind: 'APPLICANT_DECLARATION', documentId: docs[0].id, typedName: 'Test Citizen', role: 'CITIZEN', reason: application.referenceNo });
    expect(signature.sha256).toBe(sha256(fileOf(docs[0])));

    expect(out.attachments).toHaveLength(1);
    expect(out.attachments[0].filename).toBe(`GS2-submission-received-${application.referenceNo}.pdf`);
    expect(isPdf(out.attachments[0].content)).toBe(true);
    expect(out.next).toBeUndefined();
  });
});

test('SUBMITTED without a proper declaration: GS1 is made but not signed', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'SUBMITTED', formData: EVENT });
    await issueFor('SUBMITTED', ctxFor(tx, application, { actor: citizen(), extra: { declaration: { typedName: 'Test Citizen', agreed: 'yes' } } }));

    expect(await tx.document.count({ where: { applicationId: application.id, kind: 'GS1' } })).toBe(1);
    expect(await tx.signature.count({ where: { applicationId: application.id } })).toBe(0);
  });
});

test('REJECTED after payment refunds it and says so; REVERTED sends a GS2', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'REJECTED' });
    const stamp = crypto.randomBytes(4).toString('hex');
    await tx.payment.create({ data: { applicationId: application.id, invoiceNo: `JEST-INV-${stamp}`, amount: '500', status: 'PAID', method: 'MOCK', receiptNo: `JEST-RCP-${stamp}`, paidAt: NOW } });

    const out = await issueFor('REJECTED', ctxFor(tx, application, { comment: 'Venue not licensed' }));
    const payment = await tx.payment.findFirst({ where: { applicationId: application.id } });
    expect(payment.status).toBe('REFUNDED');
    expect(payment.refundedAt).toEqual(NOW);
    expect(out.attachments[0].filename).toBe(`GS2-not-approved-${application.referenceNo}.pdf`);

    const returned = await issueFor('REVERTED', ctxFor(tx, application, { comment: 'Add the venue letter' }));
    expect(returned.attachments[0].filename).toBe(`GS2-returned-${application.referenceNo}.pdf`);
  });
});

test('APPROVED_FOR_PAYMENT: one invoice, a signed decision letter, then the system moves it to PENDING_PAYMENT', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'APPROVED_FOR_PAYMENT', feeAmount: '500' });
    const ctx = ctxFor(tx, application);

    const out = await issueFor('APPROVED_FOR_PAYMENT', ctx);

    const payments = await tx.payment.findMany({ where: { applicationId: application.id } });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ status: 'PENDING' });
    expect(payments[0].invoiceNo).toMatch(/^INV-\d{4}-\d{5}$/);
    expect(String(payments[0].amount)).toBe('500');

    const docs = await tx.document.findMany({ where: { applicationId: application.id }, orderBy: { id: 'asc' } });
    expect(docs.map((d) => d.kind)).toEqual(['LETTER', 'INVOICE']);
    const [signature] = await tx.signature.findMany({ where: { applicationId: application.id } });
    expect(signature).toMatchObject({ kind: 'OFFICIAL', documentId: docs[0].id, signerId: adminUser.id, role: 'ADMIN' });
    expect(signature.sha256).toBe(sha256(fileOf(docs[0])));

    // Nothing is emailed here; the system move runs later (the hook calls next() last)
    expect(out.attachments).toEqual([]);
    expect(ctx.changeStatus).not.toHaveBeenCalled();
    await out.next();
    expect(ctx.changeStatus).toHaveBeenCalledWith(application.id, 'PENDING_PAYMENT', { ...SYSTEM_ACTOR, id: adminUser.id });
  });
});

test('PENDING_PAYMENT: the email carries the GS2, the invoice and the decision letter', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'APPROVED_FOR_PAYMENT', feeAmount: '500' });
    await issueFor('APPROVED_FOR_PAYMENT', ctxFor(tx, application));

    const out = await issueFor('PENDING_PAYMENT', ctxFor(tx, application, { actor: SYSTEM_ACTOR }));
    const invoice = await tx.payment.findFirst({ where: { applicationId: application.id } });
    expect(out.attachments.map((a) => a.filename)).toEqual([
      `GS2-payment-required-${application.referenceNo}.pdf`,
      `Invoice-${invoice.invoiceNo}.pdf`,
      `Decision-letter-${application.referenceNo}.pdf`,
    ]);
    expect(out.attachments.every((a) => isPdf(a.content))).toBe(true);
  });
});

test('PAYMENT_PAID: a receipt for the paid payment', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'PAYMENT_PAID' });
    const stamp = crypto.randomBytes(4).toString('hex');
    await tx.payment.create({ data: { applicationId: application.id, invoiceNo: `JEST-INV-${stamp}`, amount: '500', status: 'PAID', method: 'MOCK', receiptNo: `JEST-RCP-${stamp}`, providerReference: `JEST-MOCK-${stamp}`, paidAt: NOW } });

    const out = await issueFor('PAYMENT_PAID', ctxFor(tx, application, { actor: citizen() }));
    expect(out.attachments.map((a) => a.filename)).toEqual([`Receipt-JEST-RCP-${stamp}.pdf`]);
    expect(await tx.document.count({ where: { applicationId: application.id, kind: 'RECEIPT' } })).toBe(1);
  });
});

test('APPROVED_FOR_ISSUANCE: certificate with a CRT- number and the event dates, GS3 + letter signed, once only', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'APPROVED_FOR_ISSUANCE', formData: EVENT });
    const ctx = ctxFor(tx, application);

    const out = await issueFor('APPROVED_FOR_ISSUANCE', ctx);

    const certificate = await tx.certificate.findUnique({ where: { applicationId: application.id } });
    expect(certificate.certificateNo).toMatch(/^CRT-\d{4}-\d{5}$/);
    expect(certificate.verificationCode).toMatch(/^[A-Za-z0-9_-]{22}$/); // 128 random bits
    expect(certificate.validFrom.toISOString()).toBe('2027-01-10T16:00:00.000Z'); // 18:00 Lusaka (UTC+2)
    expect(certificate.validTo.toISOString()).toBe('2027-01-10T21:00:00.000Z');

    const docs = await tx.document.findMany({ where: { applicationId: application.id }, orderBy: { id: 'asc' } });
    expect(docs.map((d) => d.kind)).toEqual(['GS3', 'LETTER']);
    expect(certificate.documentId).toBe(docs[0].id);
    const signatures = await tx.signature.findMany({ where: { applicationId: application.id }, orderBy: { id: 'asc' } });
    expect(signatures.map((s) => [s.documentId, s.kind, s.reason])).toEqual([
      [docs[0].id, 'OFFICIAL', certificate.certificateNo],
      [docs[1].id, 'OFFICIAL', certificate.certificateNo],
    ]);
    expect(signatures.map((s) => s.sha256)).toEqual(docs.map((d) => sha256(fileOf(d))));

    expect(out.attachments).toEqual([]);
    await out.next();
    expect(ctx.changeStatus).toHaveBeenCalledWith(application.id, 'PERMIT_ISSUED', { ...SYSTEM_ACTOR, id: adminUser.id });

    // Running it again (e.g. a retry) never makes a second certificate, but still moves it on
    const again = await issueFor('APPROVED_FOR_ISSUANCE', ctxFor(tx, application));
    expect(await tx.certificate.count({ where: { applicationId: application.id } })).toBe(1);
    expect(await tx.document.count({ where: { applicationId: application.id } })).toBe(2);
    expect(typeof again.next).toBe('function');
  });
});

test('PERMIT_ISSUED: the email carries the GS2, the GS3 and the letter (the service letter, not the decision letter)', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'APPROVED_FOR_PAYMENT', formData: EVENT, feeAmount: '500' });
    await issueFor('APPROVED_FOR_PAYMENT', ctxFor(tx, application));
    await issueFor('APPROVED_FOR_ISSUANCE', ctxFor(tx, application));
    const { certificateNo } = await tx.certificate.findUnique({ where: { applicationId: application.id } });

    const out = await issueFor('PERMIT_ISSUED', ctxFor(tx, application, { actor: SYSTEM_ACTOR }));
    expect(out.attachments.map((a) => a.filename)).toEqual([
      `GS2-permit-issued-${application.referenceNo}.pdf`,
      `GS3-${certificateNo}.pdf`,
      `Letter-${certificateNo}.pdf`,
    ]);
  });
});

test('Arts grant (no fee): validity is the project period; artist registration: 5 years', async () => {
  await inRollback(async (tx) => {
    const grant = await makeApplication(tx, 'arts-grant', { status: 'APPROVED_FOR_ISSUANCE', feeAmount: '0', formData: { projectTitle: 'Jest Mural', amountRequested: 20000, startDate: '2027-02-01', endDate: '2027-07-31' } });
    await issueFor('APPROVED_FOR_ISSUANCE', ctxFor(tx, grant));
    const g = await tx.certificate.findUnique({ where: { applicationId: grant.id } });
    expect(g.validFrom.toISOString()).toBe('2027-01-31T22:00:00.000Z'); // 1 Feb 00:00 Lusaka
    expect(await tx.payment.count({ where: { applicationId: grant.id } })).toBe(0);

    const reg = await makeApplication(tx, 'artist-registration', { status: 'APPROVED_FOR_ISSUANCE', formData: { stageName: 'Jest Band', artForm: 'Music' } });
    await issueFor('APPROVED_FOR_ISSUANCE', ctxFor(tx, reg));
    const r = await tx.certificate.findUnique({ where: { applicationId: reg.id } });
    expect(r.validTo.getUTCFullYear() - r.validFrom.getUTCFullYear()).toBe(5);
  });
});

// ---------- Running a step again (scripts/retry-stuck.js) ----------

test('APPROVED_FOR_PAYMENT run twice: still one invoice, one letter, one signature, and it still moves on', async () => {
  await inRollback(async (tx) => {
    const application = await makeApplication(tx, 'event-permit', { status: 'APPROVED_FOR_PAYMENT', feeAmount: '500' });
    const firstFiles = [];
    await issueFor('APPROVED_FOR_PAYMENT', ctxFor(tx, application, { savedFiles: firstFiles }));
    expect(firstFiles).toHaveLength(2); // the letter and the invoice, so the hook can delete them on a rollback

    const ctx = ctxFor(tx, application, { savedFiles: [] });
    const again = await issueFor('APPROVED_FOR_PAYMENT', ctx);

    expect(await tx.payment.count({ where: { applicationId: application.id } })).toBe(1);
    expect((await tx.document.findMany({ where: { applicationId: application.id } })).map((d) => d.kind).sort()).toEqual(['INVOICE', 'LETTER']);
    expect(await tx.signature.count({ where: { applicationId: application.id } })).toBe(1);
    expect(ctx.savedFiles).toEqual([]);
    await again.next();
    expect(ctx.changeStatus).toHaveBeenCalledWith(application.id, 'PENDING_PAYMENT', { ...SYSTEM_ACTOR, id: adminUser.id });
  });
});
