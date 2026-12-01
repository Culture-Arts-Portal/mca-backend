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
// Rules: never throw back to the caller, never write a status directly (later: Person 3's
// applyStatusChange), never log personal data (D18).
//
// Now: the citizen's email for each status. Later in the same place: the invoice (Week 4),
// GS1 / GS2 / letters / GS3 PDFs (Week 6), the certificate (Week 7).
const prisma = require('../../config/db');
const { sendMail } = require('./mailer');
const { buildEmail } = require('./emailTemplates');

const SYSTEM_ACTOR = Object.freeze({ id: null, name: 'System', role: 'SYSTEM' });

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
  };
}

async function onStatusChange(application, from, to, actor, comment, extra = {}) {
  const kind = EMAIL_FOR_STATUS[to];
  if (!kind) return;

  try {
    const app = await loadDetails(application?.id);
    if (!app || !app.user?.email) {
      console.error(`[hook] ${to}: no application or no email for application ${application?.id}`);
      return;
    }
    const email = buildEmail(kind, templateData(app, comment));
    await sendMail({ kind, to: app.user.email, ...email });
  } catch (err) {
    // Never throw back: the status change is already saved. Log the error type only (no personal data).
    console.error(`[hook] ${to}: failed for application ${application?.id} (${err.name})`);
  }
}

module.exports = { onStatusChange, SYSTEM_ACTOR, EMAIL_FOR_STATUS };
