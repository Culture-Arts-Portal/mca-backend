// src/modules/notifications/onStatusChange.js
// Person 6's status hook. Person 3's updateStatus and the submit call it AFTER the new status and its
// history row are saved, without waiting for it (API.md, "Notifications and the status hook"):
//
//   onStatusChange(application, from, to, actor, comment, extra).catch(...)
//
//   application  the application as saved (at least its id)
//   from, to     the old and new status, e.g. 'UNDER_REVIEW', 'REVERTED'
//   actor        who made the change: { id, name, role }; the system is { id: null, name: 'System', role: 'SYSTEM' }
//   comment      the officer's comment, or null
//   extra        anything else, e.g. { declaration } at submit
//
// Rules: never throw back to the caller, never write a status directly (system moves go through
// Person 3's changeStatus), never log personal data (D18).
//
// For each status: first the documents (issueDocuments.js: GS1, GS2, invoice, receipt, letters, GS3,
// certificate, signatures, refunds), then the citizen's email with those PDFs attached, then the
// system move if there is one (APPROVED_FOR_PAYMENT -> PENDING_PAYMENT, APPROVED_FOR_ISSUANCE -> PERMIT_ISSUED).
// If the documents fail, the email is still sent and the error is logged without personal data.
//
// All or nothing: each status's documents are saved in ONE transaction. If any part fails (a PDF, a
// number, a signature), none of its rows are kept and the files already written are deleted, so the
// step can simply run again: scripts/retry-stuck.js does that for cases left at APPROVED_FOR_PAYMENT
// or APPROVED_FOR_ISSUANCE (their system move never ran).
const prisma = require('../../config/db');
const storage = require('../documents/storage');
const { sendMail } = require('./mailer');
const { buildEmail } = require('./emailTemplates');
const { issueFor } = require('./issueDocuments');
const { changeStatus } = require('../applications/statusChange');

const SYSTEM_ACTOR = Object.freeze({ id: null, name: 'System', role: 'SYSTEM' });

// Making the PDFs happens inside the transaction, so it gets more time than Prisma's 5-second default
const TRANSACTION_TIMEOUT_MS = 60000;

// Which email each new status sends. Statuses not listed send nothing (e.g. UNDER_REVIEW: the case
// was only assigned; APPROVED_FOR_PAYMENT / APPROVED_FOR_ISSUANCE: the next system step emails).
const EMAIL_FOR_STATUS = {
  SUBMITTED: 'submission-received',
  REVERTED: 'reverted',
  PENDING_PAYMENT: 'payment-required',
  PAYMENT_PAID: 'payment-received',
  PERMIT_ISSUED: 'permit-issued',
  REJECTED: 'rejected',
};

// Everything the templates need, in one query. Only the citizen's name and email are read from the
// user: never the NRC or the password hash.
async function loadDetails(applicationId) {
  return prisma.application.findUnique({
    where: { id: applicationId },
    select: {
      id: true,
      referenceNo: true,
      createdAt: true,
      user: { select: { name: true, email: true } },
      service: { select: { name: true } },
      payments: { orderBy: { createdAt: 'desc' } },
      certificate: { select: { certificateNo: true, validFrom: true, validTo: true } },
    },
  });
}

// The data a template needs, from the application and its latest payment.
function templateData(app, comment) {
  const payments = app.payments || [];
  const payment = payments[0];
  return {
    referenceNo: app.referenceNo,
    serviceName: app.service?.name,
    citizenName: app.user?.name,
    submittedAt: app.createdAt,
    comment,
    amount: payment?.amount != null ? String(payment.amount) : undefined,
    invoiceNo: payment?.invoiceNo,
    receiptNo: payment?.receiptNo,
    method: payment?.method,
    paidAt: payment?.paidAt,
    // A rejection after payment is refunded (A3)
    refunded: payments.some((p) => p.status === 'PAID' || p.status === 'REFUNDED'),
    certificateNo: app.certificate?.certificateNo,
    validFrom: app.certificate?.validFrom,
    validTo: app.certificate?.validTo,
  };
}

async function onStatusChange(application, from, to, actor, comment, extra = {}) {
  const id = application?.id;

  // 1. The documents for this status (and the system move to make afterwards, if any), all or nothing
  let attachments = [];
  let next = null;
  const savedFiles = [];
  try {
    ({ attachments = [], next = null } = await prisma.$transaction((tx) => issueFor(to, {
      db: tx, applicationId: id, actor: actor || SYSTEM_ACTOR, comment, extra, now: new Date(),
      changeStatus, systemActor: SYSTEM_ACTOR, savedFiles,
    }), { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 10000 }));
  } catch (err) {
    // The rows were rolled back; remove the files they would have pointed at
    await Promise.all(savedFiles.map((p) => storage.remove(p).catch(() => {})));
    console.error(`[hook] ${to}: documents failed for application ${id} (${err.name})`);
  }

  // 2. The citizen's email, with the PDFs attached
  const kind = EMAIL_FOR_STATUS[to];
  if (kind) {
    try {
      const app = await loadDetails(id);
      if (!app || !app.user?.email) {
        console.error(`[hook] ${to}: no application or no email for application ${id}`);
      } else {
        const email = buildEmail(kind, templateData(app, comment));
        await sendMail({ kind, to: app.user.email, ...email, ...(attachments.length && { attachments }) });
      }
    } catch (err) {
      // Never throw back: the status change is already saved. Log the error type only (no personal data).
      console.error(`[hook] ${to}: failed for application ${id} (${err.name})`);
    }
  }

  // 3. The system move (its own transaction; it fires this hook again for the new status)
  if (next) {
    try {
      await next();
    } catch (err) {
      console.error(`[hook] ${to}: the next system step failed for application ${id} (${err.name})`);
    }
  }
}

module.exports = { onStatusChange, SYSTEM_ACTOR, EMAIL_FOR_STATUS };
