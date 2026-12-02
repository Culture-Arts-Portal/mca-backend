// src/modules/documents/pdf/gs3.js
// GS3 "Authorisation Document": the certificate or permit itself, issued at APPROVED_FOR_ISSUANCE ->
// PERMIT_ISSUED and signed by the admin. One per application (D13).
//
//   QR code to the public verify page, issuing authority, document number, valid from/to, holder,
//   service details, conditions, digital signature block. SPECIMEN watermark (A7).
//
// The QR code links to PUBLIC_VERIFY_URL/<verification code>. The address is a setting, never hard-coded:
// localhost on a laptop, the PC's network address for a phone demo, the ministry's address in real life.
const { renderPdf, baseDocument, header, detailsTable } = require('./render');
const { signatureBlock } = require('./signatureBlock');
const { formatDate } = require('../../notifications/emailTemplates');

const day = (value) => formatDate(value).replace(/, \d\d:\d\d$/, '');

// The URL in the QR code. The code is URL-safe (base64url), but encode it anyway.
function verifyUrl(code, base = process.env.PUBLIC_VERIFY_URL || 'http://localhost:5000/api/verify') {
  return `${base.replace(/\/+$/, '')}/${encodeURIComponent(code)}`;
}

// d = { certificateNo, verificationCode, holderName, serviceName, referenceNo, issuedAt, validFrom, validTo,
//       details: [[label, value]], conditions: [...], signature: { signerName, role, signedAt } }
function gs3Definition(d = {}) {
  if (!d.verificationCode) throw new Error('A GS3 needs its verification code (for the QR code)');
  const url = verifyUrl(d.verificationCode);
  const conditions = Array.isArray(d.conditions) ? d.conditions.filter(Boolean) : [];

  return baseDocument({
    title: `GS3 ${d.certificateNo || ''}`.trim(),
    content: [
      ...header('AUTHORISATION DOCUMENT', 'Form GS3'),
      {
        columns: [
          {
            width: '*',
            stack: [detailsTable([
              ['Issuing authority', 'Ministry of Culture and Arts'],
              ['Document number', d.certificateNo],
              ['Holder', d.holderName],
              ['Service', d.serviceName],
              ['Application reference', d.referenceNo],
              ['Issued', day(d.issuedAt || new Date())],
              ['Valid from', day(d.validFrom)],
              ['Valid to', day(d.validTo)],
            ])],
          },
          {
            width: 120,
            stack: [
              { qr: url, fit: 110, alignment: 'center' },
              { text: 'Scan to check this document', fontSize: 7, alignment: 'center', margin: [0, 4, 0, 0] },
              { text: `Code: ${d.verificationCode}`, fontSize: 6, alignment: 'center', color: '#555' },
            ],
            margin: [10, 0, 0, 0],
          },
        ],
      },
      ...(Array.isArray(d.details) && d.details.length
        ? [{ text: 'Service details', style: 'section' }, detailsTable(d.details)]
        : []),
      ...(conditions.length ? [{ text: 'Conditions', style: 'section' }, { ol: conditions, margin: [0, 0, 0, 8] }] : []),
      signatureBlock({ reason: d.certificateNo || d.referenceNo, ...d.signature }),
    ],
  });
}

const buildGs3 = (data) => renderPdf(gs3Definition(data));

module.exports = { buildGs3, gs3Definition, verifyUrl };
