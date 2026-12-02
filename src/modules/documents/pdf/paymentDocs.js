// src/modules/documents/pdf/paymentDocs.js
// The invoice (at APPROVED_FOR_PAYMENT) and the receipt (at PAYMENT_PAID), as PDFs (D10 kinds INVOICE, RECEIPT).
// Same layout as the GS2: placeholder emblem, ministry header, SPECIMEN watermark, help desk (render.js).
// Money in kwacha (D3), dates in Lusaka time (D17).
//
//   const pdf = await buildInvoice({ invoiceNo, referenceNo, serviceName, citizenName, amount, issuedAt });
//   const pdf = await buildReceipt({ receiptNo, invoiceNo, referenceNo, serviceName, citizenName, amount, method, providerReference, paidAt });
const { renderPdf, baseDocument, header, detailsTable } = require('./render');
const { formatKwacha, formatDate } = require('../../notifications/emailTemplates');

// How a payment method is printed. MOCK says plainly that no real money moved.
const METHOD_NAMES = {
  MOCK: 'Mock payment (test only, no real money)',
  MOBILE_MONEY: 'Mobile money',
  CARD: 'Card',
  BANK: 'Bank transfer',
};

// One "Amount" line, big enough to find at a glance
const amountLine = (label, amount) => ({
  table: { widths: ['*', 'auto'], body: [[{ text: label, bold: true }, { text: formatKwacha(amount), bold: true, fontSize: 13 }]] },
  layout: 'noBorders',
  margin: [0, 4, 0, 12],
});

function invoiceDefinition(d = {}) {
  return baseDocument({
    title: `Invoice ${d.invoiceNo || ''}`.trim(),
    content: [
      ...header('INVOICE', 'Payment for a government service'),
      detailsTable([
        ['Invoice number', d.invoiceNo],
        ['Invoice date', formatDate(d.issuedAt || new Date())],
        ['Application reference', d.referenceNo],
        ['Service', d.serviceName],
        ['Applicant', d.citizenName],
      ]),
      amountLine('Amount due', d.amount),
      { text: 'How to pay', style: 'section' },
      { text: 'Pay this invoice in your account on the e-services portal. Your application moves on once a case officer has verified the payment.', margin: [0, 0, 0, 8] },
      { text: 'Keep the invoice number: it appears on your receipt.', italics: true },
    ],
  });
}

function receiptDefinition(d = {}) {
  return baseDocument({
    title: `Receipt ${d.receiptNo || ''}`.trim(),
    content: [
      ...header('OFFICIAL RECEIPT', 'Payment received'),
      detailsTable([
        ['Receipt number', d.receiptNo],
        ['Paid on', formatDate(d.paidAt)],
        ['Invoice number', d.invoiceNo],
        ['Application reference', d.referenceNo],
        ['Service', d.serviceName],
        ['Applicant', d.citizenName],
        ['Payment method', METHOD_NAMES[d.method] || d.method],
        ['Provider reference', d.providerReference],
      ]),
      amountLine('Amount paid', d.amount),
      { text: 'A case officer verifies the payment before your document is issued.', italics: true },
    ],
  });
}

const buildInvoice = (data) => renderPdf(invoiceDefinition(data));
const buildReceipt = (data) => renderPdf(receiptDefinition(data));

module.exports = { buildInvoice, buildReceipt, invoiceDefinition, receiptDefinition, METHOD_NAMES };
