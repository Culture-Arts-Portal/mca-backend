// src/modules/notifications/emailTemplates.js
// The emails a citizen gets when their application changes status. Pure functions: data in,
// { subject, text, html } out. No database, no sending (mailer.js sends), so they're easy to test.
//
// Every email has a plain-text and an HTML version. Anything that comes from people (names, the
// officer's comment, service names) is escaped in the HTML, so it can never inject HTML or links.
// Money is kwacha (D3, "1500" -> "K1,500.00"); dates are shown in Lusaka time (D17).

const HELP_DESK = 'Help desk: Ministry of Culture and Arts e-services (student project, not a real service).';
const SPECIMEN_NOTE = 'SPECIMEN: this email comes from a student project and has no legal value.';

// "<b>" -> "&lt;b&gt;", so text from people is shown as text, never run as HTML.
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// "1500" or 1500 -> "K1,500.00"
function formatKwacha(amount) {
  const number = Number(amount);
  if (!Number.isFinite(number)) return 'K—';
  return `K${number.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// A date in Lusaka time, e.g. "1 Dec 2026, 12:00"
function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lusaka', dateStyle: 'medium', timeStyle: 'short' })
    .format(new Date(value));
}

// Builds the text and HTML versions from the same lines, so they always say the same thing.
// `rows` are [label, value] pairs shown as a small table; `paragraphs` are plain sentences.
function layout({ subject, greetingName, paragraphs, rows = [], action }) {
  const textRows = rows.map(([label, value]) => `${label}: ${value}`);
  const text = [
    `Dear ${greetingName || 'applicant'},`,
    '',
    ...paragraphs,
    ...(textRows.length ? ['', ...textRows] : []),
    ...(action ? ['', action] : []),
    '',
    HELP_DESK,
    SPECIMEN_NOTE,
  ].join('\n');

  const htmlRows = rows
    .map(([label, value]) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${escapeHtml(label)}</td><td><b>${escapeHtml(value)}</b></td></tr>`)
    .join('');
  const html = [
    '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:600px">',
    '<p style="font-weight:bold;letter-spacing:1px">MINISTRY OF CULTURE AND ARTS</p>',
    `<p>Dear ${escapeHtml(greetingName || 'applicant')},</p>`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    htmlRows ? `<table style="border-collapse:collapse">${htmlRows}</table>` : '',
    action ? `<p><b>${escapeHtml(action)}</b></p>` : '',
    `<p style="color:#777;font-size:12px">${escapeHtml(HELP_DESK)}<br>${escapeHtml(SPECIMEN_NOTE)}</p>`,
    '</div>',
  ].join('\n');

  return { subject, text, html };
}

// One builder per email. `d` holds what the hook knows about the application.
const TEMPLATES = {
  'submission-received': (d) => layout({
    subject: `Application ${d.referenceNo} received`,
    greetingName: d.citizenName,
    paragraphs: [`We have received your application for ${d.serviceName}. A case officer will review it.`],
    rows: [['Reference number', d.referenceNo], ['Submitted', formatDate(d.submittedAt)]],
    action: 'Keep your reference number. Your application form (GS1) and this notice (GS2) are in your account.',
  }),

  reverted: (d) => layout({
    subject: `Action needed: application ${d.referenceNo}`,
    greetingName: d.citizenName,
    paragraphs: [
      `Your application for ${d.serviceName} has been sent back to you for changes.`,
      `What to fix: ${d.comment || 'see the comment in your account.'}`,
    ],
    rows: [['Reference number', d.referenceNo]],
    action: 'Make the changes in your account and submit the application again.',
  }),

  'payment-required': (d) => layout({
    subject: `Payment required: application ${d.referenceNo}`,
    greetingName: d.citizenName,
    paragraphs: [`Your application for ${d.serviceName} has been approved for payment.`],
    rows: [['Reference number', d.referenceNo], ['Invoice number', d.invoiceNo], ['Amount due', formatKwacha(d.amount)]],
    action: 'Pay the invoice in your account. The decision letter, invoice and notice (GS2) are attached there.',
  }),

  'payment-received': (d) => layout({
    subject: `Payment received: application ${d.referenceNo}`,
    greetingName: d.citizenName,
    paragraphs: [`Thank you. We have received your payment for ${d.serviceName}.`],
    rows: [
      ['Reference number', d.referenceNo],
      ['Receipt number', d.receiptNo],
      ['Amount paid', formatKwacha(d.amount)],
      ['Payment method', d.method],
      ['Paid', formatDate(d.paidAt)],
    ],
    action: 'Your receipt is in your account. A case officer will now verify the payment.',
  }),

  'permit-issued': (d) => layout({
    subject: `Issued: ${d.serviceName} (${d.referenceNo})`,
    greetingName: d.citizenName,
    paragraphs: [`Your application for ${d.serviceName} has been approved and your document has been issued.`],
    rows: [
      ['Reference number', d.referenceNo],
      ['Certificate number', d.certificateNo],
      ['Valid from', formatDate(d.validFrom)],
      ['Valid to', formatDate(d.validTo)],
    ],
    action: 'Download your certificate or permit (GS3) and letter from your account. Anyone can check it with its QR code.',
  }),

  rejected: (d) => layout({
    subject: `Decision on application ${d.referenceNo}`,
    greetingName: d.citizenName,
    paragraphs: [
      `We are sorry: your application for ${d.serviceName} has not been approved.`,
      `Reason: ${d.comment || 'see the decision in your account.'}`,
      ...(d.refunded ? [`Your payment of ${formatKwacha(d.amount)} will be refunded.`] : []),
    ],
    rows: [['Reference number', d.referenceNo]],
  }),
};

// buildEmail('payment-required', { referenceNo, serviceName, citizenName, invoiceNo, amount })
function buildEmail(kind, data = {}) {
  const template = TEMPLATES[kind];
  if (!template) throw new Error(`Unknown email template: ${kind}`);
  return template(data);
}

module.exports = { buildEmail, escapeHtml, formatKwacha, formatDate, KINDS: Object.keys(TEMPLATES) };
