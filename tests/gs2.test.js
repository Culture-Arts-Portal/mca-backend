// GS2 Notice of Government Action (src/modules/documents/pdf/gs2.js). Made-up test data only.
const { buildGs2, gs2Definition, NOTICES } = require('../src/modules/documents/pdf/gs2');

const data = {
  referenceNo: 'MCA-2026-00012',
  serviceName: 'Event / Performance Permit',
  citizenName: 'Test Citizen',
  noticeDate: '2026-12-01T10:00:00.000Z',
};

// All the text in a document definition, so tests can check what the notice says.
function allText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(allText).join(' ');
  if (typeof node === 'object') return ['text', 'stack', 'columns', 'ul', 'table', 'body'].map((k) => allText(node[k])).join(' ');
  return '';
}
const textOf = (notice, extra = {}) => allText(gs2Definition(notice, { ...data, ...extra }).content);

test('there is a notice for each GS2 the brief asks for', () => {
  expect(NOTICES).toEqual(['SUBMISSION_RECEIVED', 'REVERTED', 'PAYMENT_REQUIRED', 'PERMIT_ISSUED', 'REJECTED']);
});

test('every notice has the GS2 header and the case details', () => {
  for (const notice of NOTICES) {
    const text = textOf(notice);
    expect(text).toContain('MINISTRY OF CULTURE AND ARTS');
    expect(text).toContain('NOTICE OF GOVERNMENT ACTION');
    expect(text).toContain('Form GS2');
    expect(text).toContain('MCA-2026-00012');
    expect(text).toContain('Event / Performance Permit');
    expect(text).toContain('1 Dec 2026, 12:00'); // notice date in Lusaka time
  }
});

test('every notice carries the SPECIMEN watermark and the help desk', () => {
  const definition = gs2Definition('PERMIT_ISSUED', data);
  expect(definition.watermark.text).toContain('SPECIMEN');
  expect(allText(definition.footer(1, 1).columns)).toContain('Help desk');
});

test('payment required shows the invoice and the amount in kwacha', () => {
  const text = textOf('PAYMENT_REQUIRED', { invoiceNo: 'INV-2026-00007', amount: '1500' });
  expect(text).toContain('Payment required');
  expect(text).toContain('INV-2026-00007');
  expect(text).toContain('Pay K1,500.00 (invoice INV-2026-00007).');
});

test('permit issued shows the certificate number and validity', () => {
  const text = textOf('PERMIT_ISSUED', { certificateNo: 'CRT-2026-00003', validFrom: '2026-12-20T08:00:00Z', validTo: '2026-12-21T20:00:00Z' });
  expect(text).toContain('CRT-2026-00003');
  expect(text).toContain('20 Dec 2026, 10:00');
});

test("reverted and rejected show the officer's comment; rejected after payment mentions the refund", () => {
  expect(textOf('REVERTED', { comment: 'Please add the venue letter' })).toContain('Please add the venue letter');
  expect(textOf('REJECTED', { comment: 'The venue is not licensed' })).toContain('Reason: The venue is not licensed');
  expect(textOf('REJECTED', { refunded: true, amount: '500' })).toContain('K500.00 will be refunded');
  expect(textOf('REJECTED')).not.toContain('refunded');
});

test('the documents list appears only when there are documents', () => {
  expect(textOf('PAYMENT_REQUIRED', { documents: ['Decision letter', 'Invoice INV-2026-00007'] })).toContain('Invoice INV-2026-00007');
  expect(textOf('SUBMISSION_RECEIVED')).not.toContain('Documents (available in your account)');
});

test('missing values show as a dash, never "undefined"', () => {
  expect(textOf('PAYMENT_REQUIRED', { referenceNo: undefined })).not.toContain('undefined');
});

test('an unknown notice is a programming error', () => {
  expect(() => gs2Definition('BANANA', data)).toThrow('Unknown GS2 notice: BANANA');
});

test('buildGs2 renders a real PDF', async () => {
  const pdf = await buildGs2('SUBMISSION_RECEIVED', data);
  expect(Buffer.isBuffer(pdf)).toBe(true);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.length).toBeGreaterThan(1000);
});
