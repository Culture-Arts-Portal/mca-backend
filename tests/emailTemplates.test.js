// Email templates (src/modules/notifications/emailTemplates.js). Made-up test data only.
const { buildEmail, escapeHtml, formatKwacha, formatDate, KINDS } = require('../src/modules/notifications/emailTemplates');

const base = {
  referenceNo: 'MCA-2026-00012',
  serviceName: 'Event / Performance Permit',
  citizenName: 'Test Citizen',
};

test('there is a template for each email the hook sends', () => {
  expect(KINDS).toEqual(['submission-received', 'reverted', 'payment-required', 'payment-received', 'permit-issued', 'rejected']);
});

test('every template gives a subject, a text and an HTML version with the reference number and the specimen note', () => {
  for (const kind of KINDS) {
    const email = buildEmail(kind, { ...base, amount: '1500', comment: 'x' });
    expect(email.subject).toContain('MCA-2026-00012');
    expect(email.text).toContain('Dear Test Citizen,');
    expect(email.text).toContain('SPECIMEN');
    expect(email.html).toContain('MCA-2026-00012');
  }
});

test('payment required shows the invoice number and the amount in kwacha', () => {
  const email = buildEmail('payment-required', { ...base, invoiceNo: 'INV-2026-00007', amount: '1500' });

  expect(email.subject).toBe('Payment required: application MCA-2026-00012');
  expect(email.text).toContain('Invoice number: INV-2026-00007');
  expect(email.text).toContain('Amount due: K1,500.00');
});

test('the receipt email shows the receipt number, the method and the date in Lusaka time', () => {
  const email = buildEmail('payment-received', {
    ...base, receiptNo: 'RCP-2026-00007', amount: '1500', method: 'MOCK', paidAt: '2026-12-01T10:00:00.000Z',
  });

  expect(email.text).toContain('Receipt number: RCP-2026-00007');
  expect(email.text).toContain('Payment method: MOCK');
  expect(email.text).toContain('Paid: 1 Dec 2026, 12:00'); // 10:00 UTC = 12:00 in Lusaka
});

test("reverted and rejected include the officer's comment", () => {
  expect(buildEmail('reverted', { ...base, comment: 'Please add the venue letter' }).text)
    .toContain('What to fix: Please add the venue letter');
  expect(buildEmail('rejected', { ...base, comment: 'The venue is not licensed' }).text)
    .toContain('Reason: The venue is not licensed');
});

test('rejected after payment mentions the refund; before payment it does not', () => {
  expect(buildEmail('rejected', { ...base, refunded: true, amount: '500' }).text).toContain('Your payment of K500.00 will be refunded.');
  expect(buildEmail('rejected', base).text).not.toContain('refunded');
});

test('HTML from people (names, comments) is escaped, never run', () => {
  const email = buildEmail('reverted', {
    ...base,
    citizenName: '<script>alert(1)</script>',
    comment: '<a href="http://evil.test">click here</a>',
  });

  expect(email.html).not.toContain('<script>');
  expect(email.html).not.toContain('<a href');
  expect(email.html).toContain('&lt;script&gt;');
});

test('an unknown template is a programming error', () => {
  expect(() => buildEmail('banana', base)).toThrow('Unknown email template: banana');
});

test('helpers: kwacha, dates and escaping', () => {
  expect(formatKwacha('15000')).toBe('K15,000.00');
  expect(formatKwacha(0)).toBe('K0.00');
  expect(formatKwacha('not a number')).toBe('K—');
  expect(formatDate(null)).toBe('—');
  expect(escapeHtml(`"Tom & Jerry's" <b>`)).toBe('&quot;Tom &amp; Jerry&#39;s&quot; &lt;b&gt;');
});
