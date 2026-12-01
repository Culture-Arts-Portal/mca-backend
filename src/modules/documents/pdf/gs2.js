// src/modules/documents/pdf/gs2.js
// GS2 "Notice of Government Action", adapted from the government form: case details, notice type,
// action required, instructions, documents, the decision, and the help desk (in the footer).
//
// Sent at SUBMITTED ("Submission received"), PENDING_PAYMENT ("Payment required") and
// PERMIT_ISSUED ("Permit issued"); REVERTED and REJECTED are suggested in the brief and ready here.
//
//   const pdf = await buildGs2('PAYMENT_REQUIRED', { referenceNo, serviceName, citizenName, ... });
const { renderPdf, baseDocument, header, detailsTable } = require('./render');
const { formatKwacha, formatDate } = require('../../notifications/emailTemplates');

// What each notice says. `rows` adds notice-specific details; `action` and `instructions` tell the
// citizen what to do next; `decision` is the outcome so far.
const NOTICES = {
  SUBMISSION_RECEIVED: {
    type: 'Submission received',
    decision: () => 'Pending: your application will be reviewed by a case officer.',
    action: () => 'None for now.',
    instructions: () => 'Keep your reference number. You will be notified when the application moves on.',
    rows: (d) => [['Submitted', formatDate(d.submittedAt)]],
  },
  REVERTED: {
    type: 'Application returned for changes',
    decision: () => 'Returned to the applicant for changes.',
    action: (d) => d.comment || 'See the comment in your account.',
    instructions: () => 'Make the changes in your account and submit the application again.',
    rows: () => [],
  },
  PAYMENT_REQUIRED: {
    type: 'Payment required',
    decision: () => 'Approved for payment.',
    action: (d) => `Pay ${formatKwacha(d.amount)} (invoice ${d.invoiceNo || '—'}).`,
    instructions: () => 'Pay the invoice in your account. A case officer verifies the payment before the document is issued.',
    rows: (d) => [['Invoice number', d.invoiceNo], ['Amount due', formatKwacha(d.amount)]],
  },
  PERMIT_ISSUED: {
    type: 'Permit issued',
    decision: () => 'Approved and issued.',
    action: () => 'Download your document (GS3) and letter from your account.',
    instructions: () => 'Anyone can check the document is genuine by scanning its QR code.',
    rows: (d) => [['Certificate number', d.certificateNo], ['Valid from', formatDate(d.validFrom)], ['Valid to', formatDate(d.validTo)]],
  },
  REJECTED: {
    type: 'Application not approved',
    decision: (d) => `Rejected. Reason: ${d.comment || 'see your account.'}`,
    action: (d) => (d.refunded ? `None. Your payment of ${formatKwacha(d.amount)} will be refunded.` : 'None.'),
    instructions: () => 'You may submit a new application.',
    rows: () => [],
  },
};

// The document as data (easy to test). `data.documents` is a list of document names, e.g.
// ['GS1 Application form', 'Invoice INV-2026-00007'], all available in the citizen's account.
function gs2Definition(notice, data = {}) {
  const n = NOTICES[notice];
  if (!n) throw new Error(`Unknown GS2 notice: ${notice}`);

  const documents = Array.isArray(data.documents) && data.documents.length > 0 ? data.documents : null;

  return baseDocument({
    title: `GS2 ${n.type} ${data.referenceNo || ''}`.trim(),
    content: [
      ...header('NOTICE OF GOVERNMENT ACTION', 'Form GS2'),
      { text: 'Case details', style: 'section' },
      detailsTable([
        ['Reference number', data.referenceNo],
        ['Service', data.serviceName],
        ['Applicant', data.citizenName],
        ['Notice date', formatDate(data.noticeDate || new Date())],
      ]),
      { text: 'Notice', style: 'section' },
      detailsTable([
        ['Notice type', n.type],
        ['Decision', n.decision(data)],
        ...n.rows(data),
        ['Action required', n.action(data)],
      ]),
      { text: 'Instructions', style: 'section' },
      { text: n.instructions(data), margin: [0, 0, 0, 12] },
      ...(documents
        ? [
          { text: 'Documents (available in your account)', style: 'section' },
          { ul: documents.map(String), margin: [0, 0, 0, 12] },
        ]
        : []),
    ],
  });
}

// The PDF itself, as a Buffer.
function buildGs2(notice, data) {
  return renderPdf(gs2Definition(notice, data));
}

module.exports = { buildGs2, gs2Definition, NOTICES: Object.keys(NOTICES) };
