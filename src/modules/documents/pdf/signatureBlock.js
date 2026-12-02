// src/modules/documents/pdf/signatureBlock.js
// The visible signature block on signed documents (A1), like the government one:
//
//   [EMBLEM]  Digitally signed by: <name>
//             Reason: <reference no.>
//             Location: Ministry of Culture and Arts, <station>
//             Date: <date time, Lusaka>
//
// The block only SHOWS the signature. The proof is the signatures row (signer, role, signed_at and the
// sha256 of the final PDF), which GET /api/verify/:code checks. A PDF can't contain its own hash, so
// the fingerprint is never printed here: it is computed after rendering and stored with the signature.
//
// Team lead's decision: the signer's name is the signing admin's users.name (the caller passes it),
// and the station comes from the MINISTRY_STATION setting, "Head Office, Lusaka" by default.
const { formatDate } = require('../../notifications/emailTemplates');

const DEFAULT_STATION = 'Head Office, Lusaka';

// "Ministry of Culture and Arts, Head Office, Lusaka". Read when used, so a change in .env applies.
const ministryLocation = () => `Ministry of Culture and Arts, ${process.env.MINISTRY_STATION || DEFAULT_STATION}`;

function signatureBlock({ signerName, role, reason, location = ministryLocation(), signedAt } = {}) {
  return {
    margin: [0, 18, 0, 0],
    unbreakable: true, // never split across two pages
    table: {
      widths: [60, '*'],
      body: [[
        { text: 'EMBLEM\n(placeholder)', fontSize: 6, alignment: 'center', margin: [0, 10, 0, 10] },
        {
          stack: [
            { text: `Digitally signed by: ${signerName || '—'}${role ? ` (${role})` : ''}`, bold: true },
            `Reason: ${reason || '—'}`,
            `Location: ${location}`,
            `Date: ${formatDate(signedAt)}`,
          ],
          fontSize: 9,
          margin: [6, 4, 0, 4],
        },
      ]],
    },
  };
}

// The applicant's declaration on the GS1 (typed name + tick + time), signed at submit.
function declarationBlock({ text, typedName, agreed, signedAt } = {}) {
  return {
    margin: [0, 12, 0, 0],
    unbreakable: true,
    table: {
      widths: ['*'],
      body: [[{
        stack: [
          { text: 'Declaration', bold: true, margin: [0, 0, 0, 4] },
          { text: text || 'I confirm the information in this application is true.' },
          { text: `${agreed ? '[X]' : '[ ]'} I agree    Signed (typed name): ${typedName || '—'}    Date: ${formatDate(signedAt)}`, margin: [0, 6, 0, 0], fontSize: 9 },
        ],
        margin: [6, 6, 6, 6],
      }]],
    },
  };
}

module.exports = { signatureBlock, declarationBlock, ministryLocation, DEFAULT_STATION };
