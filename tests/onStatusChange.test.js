// The status hook (src/modules/notifications/onStatusChange.js).
// The database, the mailer, the document step and Person 3's changeStatus are replaced by Jest mocks:
// no database, no Mailpit needed. The documents themselves are tested in tests/issueDocuments.test.js.
// $transaction runs the callback with a stand-in transaction client ('TX')
jest.mock('../src/config/db', () => ({ application: { findUnique: jest.fn() }, $transaction: jest.fn((fn) => fn('TX')) }));
jest.mock('../src/modules/documents/storage', () => ({ remove: jest.fn(async () => {}) }));
jest.mock('../src/modules/notifications/mailer', () => ({ sendMail: jest.fn() }));
jest.mock('../src/modules/notifications/issueDocuments', () => ({ issueFor: jest.fn() }));
jest.mock('../src/modules/applications/statusChange', () => ({ changeStatus: jest.fn() }));

const prisma = require('../src/config/db');
const { sendMail } = require('../src/modules/notifications/mailer');
const storage = require('../src/modules/documents/storage');
const { issueFor } = require('../src/modules/notifications/issueDocuments');
const { onStatusChange, SYSTEM_ACTOR, EMAIL_FOR_STATUS } = require('../src/modules/notifications/onStatusChange');

const officer = { id: 3, name: 'Test Officer', role: 'OFFICER' };

// A made-up application as the hook's query returns it
const row = (payments = []) => ({
  id: 12,
  referenceNo: 'MCA-2026-00012',
  createdAt: new Date('2026-12-01T10:00:00Z'),
  user: { name: 'Test Citizen', email: 'test.citizen@example.test' },
  service: { name: 'Event / Performance Permit' },
  payments,
});

let errors;
beforeEach(() => {
  jest.clearAllMocks();
  sendMail.mockResolvedValue({ sent: true, messageId: 'x' });
  issueFor.mockResolvedValue({ attachments: [] });
  prisma.application.findUnique.mockResolvedValue(row());
  errors = [];
  jest.spyOn(console, 'error').mockImplementation((m) => errors.push(m));
});
afterEach(() => jest.restoreAllMocks());

test('SUBMITTED emails the citizen "application received"', async () => {
  await onStatusChange({ id: 12 }, 'DRAFT', 'SUBMITTED', officer, null);

  expect(sendMail).toHaveBeenCalledTimes(1);
  const mail = sendMail.mock.calls[0][0];
  expect(mail.kind).toBe('submission-received');
  expect(mail.to).toBe('test.citizen@example.test');
  expect(mail.subject).toBe('Application MCA-2026-00012 received');
});

test("REVERTED sends the officer's comment", async () => {
  await onStatusChange({ id: 12 }, 'UNDER_REVIEW', 'REVERTED', officer, 'Please add the venue letter');

  expect(sendMail.mock.calls[0][0].text).toContain('What to fix: Please add the venue letter');
});

test('REJECTED after payment mentions the refund; before payment it does not', async () => {
  prisma.application.findUnique.mockResolvedValue(row([{ status: 'PAID', amount: '500', createdAt: new Date() }]));
  await onStatusChange({ id: 12 }, 'UNDER_REVIEW', 'REJECTED', officer, 'Venue not licensed');
  expect(sendMail.mock.calls[0][0].text).toContain('K500.00 will be refunded');

  sendMail.mockClear();
  prisma.application.findUnique.mockResolvedValue(row());
  await onStatusChange({ id: 12 }, 'UNDER_REVIEW', 'REJECTED', officer, 'Venue not licensed');
  expect(sendMail.mock.calls[0][0].text).not.toContain('refunded');
});

test('statuses without an email send nothing and do not touch the database', async () => {
  for (const to of ['UNDER_REVIEW', 'APPROVED_FOR_PAYMENT', 'APPROVED_FOR_ISSUANCE', 'DRAFT']) {
    await onStatusChange({ id: 12 }, 'SUBMITTED', to, SYSTEM_ACTOR, null);
  }
  expect(sendMail).not.toHaveBeenCalled();
  expect(prisma.application.findUnique).not.toHaveBeenCalled();
});

test('the query reads only the name and email of the citizen, never the NRC or password hash', async () => {
  await onStatusChange({ id: 12 }, 'DRAFT', 'SUBMITTED', officer, null);

  const query = prisma.application.findUnique.mock.calls[0][0];
  expect(query.select.user).toEqual({ select: { name: true, email: true } });
});

test('a database error is caught, logged without personal data, and never thrown back', async () => {
  prisma.application.findUnique.mockRejectedValue(new Error('connection lost for test.citizen@example.test'));

  await expect(onStatusChange({ id: 12 }, 'DRAFT', 'SUBMITTED', officer, null)).resolves.toBeUndefined();
  expect(sendMail).not.toHaveBeenCalled();
  expect(errors).toEqual(['[hook] SUBMITTED: failed for application 12 (Error)']);
  expect(errors.join(' ')).not.toContain('example.test');
});

test('an unknown application sends nothing and does not throw', async () => {
  prisma.application.findUnique.mockResolvedValue(null);

  await expect(onStatusChange({ id: 999 }, 'DRAFT', 'SUBMITTED', officer, null)).resolves.toBeUndefined();
  expect(sendMail).not.toHaveBeenCalled();
});

test('every status that sends an email has a template', () => {
  const { KINDS } = require('../src/modules/notifications/emailTemplates');
  for (const kind of Object.values(EMAIL_FOR_STATUS)) expect(KINDS).toContain(kind);
});

test('the system actor is fixed and cannot be changed by accident', () => {
  expect(SYSTEM_ACTOR).toEqual({ id: null, name: 'System', role: 'SYSTEM' });
  expect(Object.isFrozen(SYSTEM_ACTOR)).toBe(true);
});

// ---------- With the documents (step 6) ----------

test('the PDFs from the document step are attached to the email', async () => {
  const pdf = { filename: 'GS2-submission-received-MCA-2026-00012.pdf', content: Buffer.from('%PDF-'), contentType: 'application/pdf' };
  issueFor.mockResolvedValue({ attachments: [pdf] });

  await onStatusChange({ id: 12 }, 'DRAFT', 'SUBMITTED', officer, null, { declaration: { typedName: 'Test Citizen', agreed: true } });

  expect(issueFor).toHaveBeenCalledWith('SUBMITTED', expect.objectContaining({ applicationId: 12, actor: officer, extra: { declaration: { typedName: 'Test Citizen', agreed: true } } }));
  expect(sendMail.mock.calls[0][0].attachments).toEqual([pdf]);
});

test('the system move runs last, after the email', async () => {
  const order = [];
  sendMail.mockImplementation(async () => { order.push('email'); return { sent: true }; });
  issueFor.mockResolvedValue({ attachments: [], next: async () => order.push('system move') });

  await onStatusChange({ id: 12 }, 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', officer, null);
  // APPROVED_FOR_ISSUANCE sends no email itself; the move to PERMIT_ISSUED does
  expect(order).toEqual(['system move']);

  order.length = 0;
  issueFor.mockResolvedValue({ attachments: [], next: async () => order.push('system move') });
  await onStatusChange({ id: 12 }, 'UNDER_REVIEW', 'REVERTED', officer, 'Fix it');
  expect(order).toEqual(['email', 'system move']);
});

test('if the documents fail, the email is still sent and nothing is thrown back', async () => {
  issueFor.mockRejectedValue(new TypeError('pdf broke for test.citizen@example.test'));

  await expect(onStatusChange({ id: 12 }, 'DRAFT', 'SUBMITTED', officer, null)).resolves.toBeUndefined();
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(errors).toEqual(['[hook] SUBMITTED: documents failed for application 12 (TypeError)']);
});

test('a failing system move is logged, never thrown back', async () => {
  issueFor.mockResolvedValue({ attachments: [], next: async () => { throw new Error('409'); } });

  await expect(onStatusChange({ id: 12 }, 'UNDER_REVIEW', 'APPROVED_FOR_PAYMENT', officer, null)).resolves.toBeUndefined();
  expect(errors).toEqual(['[hook] APPROVED_FOR_PAYMENT: the next system step failed for application 12 (Error)']);
});

// ---------- All or nothing ----------

test('the documents are made inside one transaction, which gets more than the 5-second default', async () => {
  await onStatusChange({ id: 12 }, 'DRAFT', 'SUBMITTED', officer, null);

  expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  expect(prisma.$transaction.mock.calls[0][1].timeout).toBeGreaterThanOrEqual(30000);
  expect(issueFor.mock.calls[0][1].db).toBe('TX'); // the transaction client, not the global one
});

test('when the documents fail, the files already written are deleted (their rows were rolled back)', async () => {
  issueFor.mockImplementation(async (to, ctx) => {
    ctx.savedFiles.push('generated/a.pdf', 'generated/b.pdf');
    throw new Error('the letter failed');
  });

  await onStatusChange({ id: 12 }, 'UNDER_REVIEW', 'APPROVED_FOR_ISSUANCE', officer, null);

  expect(storage.remove.mock.calls.map((c) => c[0])).toEqual(['generated/a.pdf', 'generated/b.pdf']);
  expect(errors).toEqual(['[hook] APPROVED_FOR_ISSUANCE: documents failed for application 12 (Error)']);
});

test('when the documents succeed, no file is deleted', async () => {
  issueFor.mockImplementation(async (to, ctx) => { ctx.savedFiles.push('generated/a.pdf'); return { attachments: [] }; });
  await onStatusChange({ id: 12 }, 'DRAFT', 'SUBMITTED', officer, null);
  expect(storage.remove).not.toHaveBeenCalled();
});
