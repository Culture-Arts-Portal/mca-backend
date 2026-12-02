// Invoice and receipt PDFs (src/modules/documents/pdf/paymentDocs.js). Made-up test data only.
const { buildInvoice, buildReceipt, invoiceDefinition, receiptDefinition } = require('../src/modules/documents/pdf/paymentDocs');

// All the text in a document definition
function allText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(allText).join(' ');
  if (typeof node === 'object') return ['text', 'stack', 'columns', 'ul', 'table', 'body'].map((k) => allText(node[k])).join(' ');
  return '';
}

const base = { referenceNo: 'MCA-2026-00012', serviceName: 'Event / Performance Permit', citizenName: 'Test Citizen', amount: '1500' };

test('the invoice shows its number, the application and the amount due in kwacha', () => {
  const text = allText(invoiceDefinition({ ...base, invoiceNo: 'INV-2026-00007', issuedAt: '2026-12-01T10:00:00Z' }).content);
  expect(text).toContain('INVOICE');
  expect(text).toContain('INV-2026-00007');
  expect(text).toContain('MCA-2026-00012');
  expect(text).toContain('Event / Performance Permit');
  expect(text).toContain('Amount due');
  expect(text).toContain('K1,500.00');
  expect(text).toContain('1 Dec 2026, 12:00'); // Lusaka time
});

test('the receipt shows receipt and invoice numbers, the method in words, and the amount paid', () => {
  const text = allText(receiptDefinition({
    ...base, receiptNo: 'RCP-2026-00007', invoiceNo: 'INV-2026-00007', method: 'MOCK', providerReference: 'MOCK-5f2c9a1e', paidAt: '2026-12-02T08:30:00Z',
  }).content);
  expect(text).toContain('OFFICIAL RECEIPT');
  expect(text).toContain('RCP-2026-00007');
  expect(text).toContain('INV-2026-00007');
  expect(text).toContain('Mock payment (test only, no real money)');
  expect(text).toContain('MOCK-5f2c9a1e');
  expect(text).toContain('Amount paid');
  expect(text).toContain('K1,500.00');
  expect(text).toContain('2 Dec 2026, 10:30');
});

test('both carry the SPECIMEN watermark', () => {
  expect(invoiceDefinition(base).watermark.text).toContain('SPECIMEN');
  expect(receiptDefinition(base).watermark.text).toContain('SPECIMEN');
});

test('missing values show as a dash, never "undefined"', () => {
  expect(allText(receiptDefinition({}).content)).not.toContain('undefined');
  expect(allText(invoiceDefinition({}).content)).not.toContain('undefined');
});

test('they render as real PDFs', async () => {
  for (const pdf of [await buildInvoice({ ...base, invoiceNo: 'INV-2026-00007' }), await buildReceipt({ ...base, receiptNo: 'RCP-2026-00007', method: 'MOCK' })]) {
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  }
});
