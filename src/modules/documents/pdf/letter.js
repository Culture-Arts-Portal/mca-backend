// src/modules/documents/pdf/letter.js
// The letters (D10 kind LETTER), signed by the admin who made the decision:
//
//   DECISION_PAYMENT    at APPROVED_FOR_PAYMENT: approved, please pay the invoice
//   ARTIST_CERTIFICATE  at PERMIT_ISSUED: the artist registration certificate letter
//   EVENT_PERMIT        at PERMIT_ISSUED: the decision letter with the permit conditions
//   GRANT_AWARD         at PERMIT_ISSUED: the award letter (amount and grant period)
//
// Conditions and validity per service come from the team lead (open point); they are passed in as data.
const { renderPdf, baseDocument, header, detailsTable } = require('./render');
const { signatureBlock } = require('./signatureBlock');
const { formatKwacha, formatDate } = require('../../notifications/emailTemplates');

const day = (value) => formatDate(value).replace(/, \d\d:\d\d$/, '');

const LETTERS = {
  DECISION_PAYMENT: (d) => ({
    title: 'DECISION LETTER',
    subject: `Your application for ${d.serviceName || 'a service'}: approved for payment`,
    paragraphs: [
      'We are pleased to inform you that your application has been approved for payment.',
      `Please pay ${formatKwacha(d.amount)} (invoice ${d.invoiceNo || '—'}) in your account. Once a case officer has verified the payment, your document will be issued.`,
    ],
  }),
  ARTIST_CERTIFICATE: (d) => ({
    title: 'CERTIFICATE LETTER',
    subject: 'Registration as an artist',
    paragraphs: [
      'We are pleased to confirm your registration as an artist with the Ministry of Culture and Arts.',
      `Your certificate ${d.certificateNo || ''} is valid from ${day(d.validFrom)} to ${day(d.validTo)}.`.replace('  ', ' '),
    ],
  }),
  EVENT_PERMIT: (d) => ({
    title: 'DECISION LETTER',
    subject: `Event permit${d.eventName ? `: ${d.eventName}` : ''}`,
    paragraphs: [
      'Your application for an event permit has been approved, subject to the conditions below.',
      `Permit ${d.certificateNo || ''} is valid from ${day(d.validFrom)} to ${day(d.validTo)}.`.replace('  ', ' '),
    ],
  }),
  GRANT_AWARD: (d) => ({
    title: 'AWARD LETTER',
    subject: 'Arts grant award',
    paragraphs: [
      `We are pleased to award you an arts grant of ${formatKwacha(d.grantAmount)}.`,
      `The grant period runs from ${day(d.validFrom)} to ${day(d.validTo)}. Grant certificate: ${d.certificateNo || '—'}.`,
    ],
  }),
};

// d = { referenceNo, serviceName, citizenName, letterDate, conditions: [...], signature: { signerName, role, signedAt }, ... }
function letterDefinition(kind, d = {}) {
  const build = LETTERS[kind];
  if (!build) throw new Error(`Unknown letter: ${kind}`);
  const l = build(d);
  const conditions = Array.isArray(d.conditions) ? d.conditions.filter(Boolean) : [];

  return baseDocument({
    title: `${l.title} ${d.referenceNo || ''}`.trim(),
    content: [
      ...header(l.title, `Our reference: ${d.referenceNo || '—'}`),
      detailsTable([['Date', day(d.letterDate || new Date())], ['To', d.citizenName], ['Subject', l.subject]]),
      { text: `Dear ${d.citizenName || 'applicant'},`, margin: [0, 4, 0, 8] },
      ...l.paragraphs.map((p) => ({ text: p, margin: [0, 0, 0, 8] })),
      ...(conditions.length
        ? [{ text: 'Conditions', style: 'section' }, { ol: conditions, margin: [0, 0, 0, 8] }]
        : []),
      { text: 'Yours faithfully,', margin: [0, 8, 0, 0] },
      signatureBlock({ reason: d.referenceNo, ...d.signature }),
    ],
  });
}

const buildLetter = (kind, data) => renderPdf(letterDefinition(kind, data));

module.exports = { buildLetter, letterDefinition, KINDS: Object.keys(LETTERS) };
