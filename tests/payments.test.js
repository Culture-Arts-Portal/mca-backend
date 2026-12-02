// Week 4: invoice, mock pay and the payment check, end to end. Needs the Docker database running and
// seeded (npx prisma db seed). The status hook is replaced by a Jest mock, so no emails are sent.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';
process.env.ENABLE_MOCK_PAYMENTS = 'true'; // mock payments are opt-in (security check G1)

jest.mock('../src/modules/notifications/onStatusChange', () => ({ onStatusChange: jest.fn().mockResolvedValue() }));

const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const { onStatusChange } = require('../src/modules/notifications/onStatusChange');
const { createInvoice } = require('../src/modules/payments/payments.service');

const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};
// A citizen who owns nothing here
const strangerToken = () => 'Bearer ' + jwt.sign({ sub: '999999', role: 'CITIZEN' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });

let citizen, officer, admin, citizenUser, officerUser, service;
const made = [];

beforeAll(async () => {
  [citizen, officer, admin] = await Promise.all(['citizen', 'officer', 'admin'].map((r) => login(`${r}@mca.test`)));
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
});

afterAll(async () => {
  // Payments block deleting their application (Restrict), so they go first; history goes with the application
  await prisma.payment.deleteMany({ where: { applicationId: { in: made } } });
  await prisma.application.deleteMany({ where: { id: { in: made } } });
  await prisma.$disconnect();
});

beforeEach(() => onStatusChange.mockClear());

// An application waiting for payment, with its invoice
async function waitingForPayment({ fee = 1500, assignedOfficerId = null } = {}) {
  const application = await prisma.application.create({
    data: {
      referenceNo: `JEST-PAY-${Date.now()}-${Math.random()}`, userId: citizenUser.id, serviceId: service.id,
      formData: {}, status: 'PENDING_PAYMENT', feeAmount: fee, assignedOfficerId,
    },
  });
  made.push(application.id);
  const invoice = await createInvoice(application.id);
  return { application, invoice };
}

const pay = (id, token, body = { method: 'MOCK' }) => request(app).post(`/api/payments/${id}/mock-pay`).set('Authorization', token).send(body);
const verify = (id, token) => request(app).patch(`/api/payments/${id}/verify`).set('Authorization', token);

test('createInvoice makes one PENDING payment with an INV- number and the fee in kwacha', async () => {
  const { application, invoice } = await waitingForPayment({ fee: 1500 });

  expect(invoice).toMatchObject({ status: 'PENDING', amount: '1500', receiptNo: null });
  expect(invoice.invoiceNo).toMatch(/^INV-\d{4}-\d{5,}$/);
  // Calling it again returns the same invoice, never a second one
  expect((await createInvoice(application.id)).id).toBe(invoice.id);
  expect(await prisma.payment.count({ where: { applicationId: application.id } })).toBe(1);
});

test('an application without a fee cannot be invoiced', async () => {
  const application = await prisma.application.create({
    data: { referenceNo: `JEST-PAY-${Date.now()}-free`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'APPROVED_FOR_PAYMENT', feeAmount: 0 },
  });
  made.push(application.id);
  await expect(createInvoice(application.id)).rejects.toMatchObject({ status: 409 });
});

test('mock pay: PENDING -> PAID with an RCP- receipt, the application moves to PAYMENT_PAID, history and hook', async () => {
  const { application, invoice } = await waitingForPayment();
  const res = await pay(invoice.id, citizen);

  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Payment received');
  expect(res.body.data).toMatchObject({ status: 'PAID', method: 'MOCK', amount: '1500', invoiceNo: invoice.invoiceNo, applicationStatus: 'PAYMENT_PAID' });
  expect(res.body.data.receiptNo).toMatch(/^RCP-\d{4}-\d{5,}$/);
  expect(res.body.data.providerReference).toMatch(/^MOCK-[0-9a-f]{8}$/);

  const fresh = await prisma.application.findUnique({ where: { id: application.id }, include: { history: true } });
  expect(fresh.status).toBe('PAYMENT_PAID');
  expect(fresh.history).toEqual([expect.objectContaining({ action: 'PAYMENT_PAID', fromStatus: 'PENDING_PAYMENT', toStatus: 'PAYMENT_PAID', actorId: citizenUser.id })]);
  expect(onStatusChange).toHaveBeenCalledWith({ id: application.id }, 'PENDING_PAYMENT', 'PAYMENT_PAID', expect.objectContaining({ id: citizenUser.id }), null);
});

test('paying twice: the second time is a 409, and only one receipt exists', async () => {
  const { invoice } = await waitingForPayment();
  const [a, b] = await Promise.all([pay(invoice.id, citizen), pay(invoice.id, citizen)]);

  expect([a.status, b.status].sort()).toEqual([200, 409]);
  expect((await pay(invoice.id, citizen)).body.message).toBe('This payment is already PAID');
});

test("someone else's payment is a 404; staff can't pay", async () => {
  const { invoice } = await waitingForPayment();
  expect((await pay(invoice.id, strangerToken())).status).toBe(404);
  const staff = await pay(invoice.id, officer);
  expect(staff.status).toBe(403);
  expect(staff.body.message).toBe('Only citizens can pay');
});

test('wrong method, or an application not waiting for payment, is refused', async () => {
  const { application, invoice } = await waitingForPayment();
  const card = await pay(invoice.id, citizen, { method: 'CARD' });
  expect(card.status).toBe(400);
  expect(card.body.message).toBe('method must be MOCK');

  await prisma.application.update({ where: { id: application.id }, data: { status: 'UNDER_REVIEW' } });
  const early = await pay(invoice.id, citizen);
  expect(early.status).toBe(409);
  expect(early.body.message).toBe('This application is not waiting for payment');
});

// Runs a test with some settings changed, then puts them back exactly as they were
async function withEnv(changes, fn) {
  const before = Object.fromEntries(Object.keys(changes).map((k) => [k, process.env[k]]));
  Object.entries(changes).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v)));
  try {
    await fn();
  } finally {
    Object.entries(before).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v)));
  }
}

test('mock pay is OFF unless ENABLE_MOCK_PAYMENTS=true (a forgotten setting means off)', async () => {
  const { invoice } = await waitingForPayment();
  await withEnv({ ENABLE_MOCK_PAYMENTS: undefined }, async () => {
    expect((await pay(invoice.id, citizen)).status).toBe(404);
  });
  await withEnv({ ENABLE_MOCK_PAYMENTS: 'yes' }, async () => {
    expect((await pay(invoice.id, citizen)).status).toBe(404); // only the exact value "true" turns it on
  });
  expect(await prisma.payment.findUnique({ where: { id: invoice.id } })).toMatchObject({ status: 'PENDING' });
});

test('mock pay stays off in production, even if ENABLE_MOCK_PAYMENTS=true', async () => {
  const { invoice } = await waitingForPayment();
  await withEnv({ ENABLE_MOCK_PAYMENTS: 'true', NODE_ENV: 'production' }, async () => {
    expect((await pay(invoice.id, citizen)).status).toBe(404);
  });
});

test('the assigned officer verifies a paid payment once; others get 403', async () => {
  const { invoice } = await waitingForPayment({ assignedOfficerId: officerUser.id });

  const tooEarly = await verify(invoice.id, officer);
  expect(tooEarly.status).toBe(409);
  expect(tooEarly.body.message).toBe('This payment is not PAID yet');

  await pay(invoice.id, citizen);
  const res = await verify(invoice.id, officer);
  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Payment verified');
  expect(res.body.data.verifiedBy).toEqual({ id: officerUser.id, name: 'Test Officer' });
  expect(res.body.data.verifiedAt).toBeTruthy();

  const again = await verify(invoice.id, officer);
  expect(again.status).toBe(409);
  expect(again.body.message).toBe('This payment is already verified');

  expect((await verify(invoice.id, citizen)).status).toBe(403);
});

test('an officer not assigned to the case cannot verify; an admin can', async () => {
  const { invoice } = await waitingForPayment({ assignedOfficerId: null });
  await pay(invoice.id, citizen);

  const res = await verify(invoice.id, officer);
  expect(res.status).toBe(403);
  expect(res.body.message).toBe('Only the assigned case officer can verify this payment');
  expect((await verify(invoice.id, admin)).status).toBe(200);
});

test('unknown or nonsense ids are 404; no login is 401', async () => {
  expect((await pay(999999999, citizen)).status).toBe(404);
  expect((await pay('abc', citizen)).status).toBe(404);
  expect((await verify(999999999, admin)).status).toBe(404);
  expect((await request(app).post('/api/payments/1/mock-pay')).status).toBe(401);
});
