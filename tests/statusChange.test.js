// Status changes and the hook (src/modules/applications/statusChange.js), end to end.
// Needs the Docker database running and seeded (npx prisma db seed), like the back office tests.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

// The hook is Person 6's: here we only check it is called, after the save, with the right arguments.
jest.mock('../src/modules/notifications/onStatusChange', () => ({
  onStatusChange: jest.fn(async () => {}),
  SYSTEM_ACTOR: Object.freeze({ id: null, name: 'System', role: 'SYSTEM' }),
  EMAIL_FOR_STATUS: {},
}));
const { onStatusChange } = require('../src/modules/notifications/onStatusChange');

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const { changeStatus } = require('../src/modules/applications/statusChange');
const { artistFiles, removeFakeUploads } = require('./helpers/uploads');

const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};
// The hook runs without waiting: give it a moment to be called.
const settle = () => new Promise((r) => setImmediate(r));

let officer, admin, citizenUser, adminUser, officerUser, service;
const made = [];

// An event permit straight in the database, at the given status and step, with a fee.
// It is assigned to officer@mca.test: case officers only act on cases assigned to them (D6, changed 2 Dec).
async function makeApplication(status, currentStep, feeAmount = 500) {
  const a = await prisma.application.create({
    data: {
      referenceNo: `JEST-SC-${Date.now()}-${made.length}`, userId: citizenUser.id, serviceId: service.id,
      formData: { eventName: 'Jest Gala' }, status, currentStep, feeAmount, assignedOfficerId: officerUser.id,
      history: { create: { action: 'SUBMITTED', toStatus: 'SUBMITTED', actorId: citizenUser.id } },
    },
  });
  made.push(a.id);
  return a;
}

beforeAll(async () => {
  [officer, admin] = await Promise.all(['officer', 'admin'].map((r) => login(`${r}@mca.test`)));
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  adminUser = await prisma.user.findUnique({ where: { email: 'admin@mca.test' } });
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
});

beforeEach(() => onStatusChange.mockClear());

afterAll(async () => {
  await prisma.payment.deleteMany({ where: { applicationId: { in: made } } });
  await prisma.application.deleteMany({ where: { id: { in: made } } });
  await removeFakeUploads();
  await prisma.$disconnect();
});

test('a staff decision fires the hook after the save, with from, to, actor and comment', async () => {
  const a = await makeApplication('SUBMITTED', 1);
  const res = await request(app).patch(`/api/applications/${a.id}/status`).set('Authorization', officer)
    .send({ action: 'RETURN', comment: 'Add the venue letter' });
  expect(res.status).toBe(200);
  await settle();

  expect(onStatusChange).toHaveBeenCalledTimes(1);
  const [application, from, to, actor, comment] = onStatusChange.mock.calls[0];
  expect(application).toEqual({ id: a.id });
  expect([from, to, comment]).toEqual(['SUBMITTED', 'REVERTED', 'Add the venue letter']);
  expect(actor).toMatchObject({ role: 'OFFICER', name: expect.any(String) });
});

test('a refused action saves nothing and fires no hook', async () => {
  const a = await makeApplication('UNDER_REVIEW', 2);
  const res = await request(app).patch(`/api/applications/${a.id}/status`).set('Authorization', officer).send({ action: 'APPROVE' });
  expect(res.status).toBe(403);
  await settle();
  expect(onStatusChange).not.toHaveBeenCalled();
});

test('the last approval of a service with a fee goes to APPROVED_FOR_PAYMENT and sets decided_at', async () => {
  const a = await makeApplication('UNDER_REVIEW', 2, 1500);
  const res = await request(app).patch(`/api/applications/${a.id}/status`).set('Authorization', admin).send({ action: 'APPROVE' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('APPROVED_FOR_PAYMENT');
  expect(res.body.data.decidedAt).toBeTruthy();
  await settle();
  expect(onStatusChange.mock.calls[0].slice(1, 3)).toEqual(['UNDER_REVIEW', 'APPROVED_FOR_PAYMENT']);
});

test('the hook\'s system moves: APPROVED_FOR_PAYMENT -> PENDING_PAYMENT, with history and its own hook call', async () => {
  const a = await makeApplication('APPROVED_FOR_PAYMENT', 2);
  const system = { id: adminUser.id, name: 'System', role: 'SYSTEM' };
  await changeStatus(a.id, 'PENDING_PAYMENT', system);
  await settle();

  const row = await prisma.application.findUnique({ where: { id: a.id }, include: { history: { orderBy: { id: 'desc' }, take: 1 } } });
  expect(row.status).toBe('PENDING_PAYMENT');
  expect(row.history[0]).toMatchObject({ fromStatus: 'APPROVED_FOR_PAYMENT', toStatus: 'PENDING_PAYMENT', actorId: adminUser.id });
  expect(onStatusChange.mock.calls[0].slice(1, 4)).toEqual(['APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT', system]);
});

test('changeStatus refuses moves the system may not make', async () => {
  const a = await makeApplication('UNDER_REVIEW', 2);
  await expect(changeStatus(a.id, 'PERMIT_ISSUED', { id: adminUser.id, name: 'System', role: 'SYSTEM' }))
    .rejects.toMatchObject({ status: 409 });
  await expect(changeStatus(a.id, 'PENDING_PAYMENT', { id: null, name: 'System', role: 'SYSTEM' })).rejects.toThrow();
  expect((await prisma.application.findUnique({ where: { id: a.id } })).status).toBe('UNDER_REVIEW');
});

test('after payment, issuance waits for the officer\'s check (409 "Verify the payment first")', async () => {
  const a = await makeApplication('PAYMENT_PAID', 2);
  const payment = await prisma.payment.create({
    data: { applicationId: a.id, invoiceNo: `INV-JEST-${a.id}`, amount: 500, status: 'PAID', method: 'MOCK', paidAt: new Date() },
  });
  const url = `/api/applications/${a.id}/status`;

  let res = await request(app).patch(url).set('Authorization', admin).send({ action: 'APPROVE' });
  expect(res.status).toBe(409);
  expect(res.body.message).toBe('Verify the payment first');

  await prisma.payment.update({ where: { id: payment.id }, data: { verifiedAt: new Date(), verifiedById: adminUser.id } });
  res = await request(app).patch(url).set('Authorization', admin).send({ action: 'APPROVE' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('APPROVED_FOR_ISSUANCE');
});

test('submit fires the hook for SUBMITTED (the citizen, with the declaration) and for the automatic assignment (the system)', async () => {
  const citizen = await login('citizen@mca.test');
  const res = await request(app).post('/api/applications').set('Authorization', citizen).send({
    serviceSlug: 'artist-registration',
    formData: {
      registeringAs: 'individual', dateOfBirth: '1995-04-12', province: 'lusaka', district: 'Lusaka',
      address: 'Plot 12, Cairo Road', artForm: 'music', genre: 'Kalindula', yearsActive: '4-10',
      bio: 'I play kalindula with my band at weddings and festivals across Lusaka province.',
      ...(await artistFiles(citizenUser.id)),
    },
    declaration: { typedName: '  test   CITIZEN ', agreed: true },
  });
  expect(res.status).toBe(201);
  made.push(res.body.data.id);
  await settle();

  const calls = onStatusChange.mock.calls.map(([a, from, to, actor]) => [a.id, from, to, actor.role]);
  expect(calls[0]).toEqual([res.body.data.id, null, 'SUBMITTED', 'CITIZEN']);
  // The declaration goes to the hook in extra, cleaned up, so Person 6 can sign the GS1
  expect(onStatusChange.mock.calls[0][5]).toEqual({ declaration: { typedName: 'test CITIZEN', agreed: true } });
  if (res.body.data.status === 'UNDER_REVIEW') {
    expect(calls[1]).toEqual([res.body.data.id, 'SUBMITTED', 'UNDER_REVIEW', 'SYSTEM']);
  }
  // The assignment's history row still names the officer it went to (D6)
  const h = await prisma.applicationHistory.findMany({ where: { applicationId: res.body.data.id }, orderBy: { id: 'asc' } });
  expect(h.map((r) => r.action)).toEqual(res.body.data.status === 'UNDER_REVIEW' ? ['SUBMITTED', 'ASSIGNED'] : ['SUBMITTED']);
});
