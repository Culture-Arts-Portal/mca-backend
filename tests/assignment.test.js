// Case assignment (D6, changed 2 Dec): an administrator assigns each case to a chosen case officer.
// Every staff member sees every case; a case officer can only act on cases assigned to them. Needs the database running and seeded.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const prisma = require('../src/config/db');

const password = 'Password123!';
const staffDoor = async (email) =>
  'Bearer ' + (await request(app).post('/api/auth/staff/login').send({ email, password })).body.data.token;

let admin, officer, officer2, officerUser, officer2User, citizenUser, caseA;

beforeAll(async () => {
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  officer2User = await prisma.user.create({
    data: { name: 'Jest Second Officer', email: `jest-assign-${Date.now()}@mca.test`, role: 'OFFICER', passwordHash: await bcrypt.hash(password, 4) },
  });
  admin = await staffDoor('admin@mca.test');
  officer = await staffDoor('officer@mca.test');
  officer2 = await staffDoor(officer2User.email);

  const service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
  caseA = await prisma.application.create({
    data: {
      referenceNo: `JEST-ASSIGN-${Date.now()}`, userId: citizenUser.id, serviceId: service.id, formData: {},
      status: 'SUBMITTED', submittedAt: new Date(), history: { create: { action: 'SUBMITTED', toStatus: 'SUBMITTED', actorId: citizenUser.id } },
    },
  });
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: caseA.id } });
  await prisma.user.deleteMany({ where: { id: officer2User.id } });
  await prisma.$disconnect();
});

const queueIds = async (token) =>
  (await request(app).get('/api/applications/queue').set('Authorization', token)).body.data.map((a) => a.id);

const queueRow = async (token) =>
  (await request(app).get('/api/applications/queue').set('Authorization', token)).body.data.find((a) => a.id === caseA.id);

test('an unassigned case: every staff member sees it, but a case officer cannot act on it', async () => {
  expect(await queueIds(admin)).toContain(caseA.id);
  expect(await queueIds(officer)).toContain(caseA.id);
  expect((await queueRow(officer)).canAct).toBe(false);
  expect((await request(app).get(`/api/applications/${caseA.referenceNo}`).set('Authorization', officer)).status).toBe(200);
  const act = await request(app).patch(`/api/applications/${caseA.id}/status`).set('Authorization', officer).send({ action: 'APPROVE' });
  expect(act.status).toBe(403);
  expect(act.body.message).toMatch(/isn.t assigned yet/);
});

test('only administrators assign, and only to an active case officer', async () => {
  const url = `/api/applications/${caseA.id}/assign`;
  expect((await request(app).patch(url).set('Authorization', officer).send({ officerId: officerUser.id })).status).toBe(403);
  expect((await request(app).patch(url).set('Authorization', admin).send({ officerId: citizenUser.id })).status).toBe(400);
  expect((await request(app).patch(url).set('Authorization', admin).send({ officerId: 'x' })).status).toBe(400);
});

test('assigning moves the case to UNDER_REVIEW and only that officer can act on it', async () => {
  const res = await request(app).patch(`/api/applications/${caseA.id}/assign`).set('Authorization', admin).send({ officerId: officerUser.id });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ status: 'UNDER_REVIEW', assignedOfficer: { id: officerUser.id } });
  expect(res.body.data.history.at(-1)).toMatchObject({ action: 'ASSIGNED', fromStatus: 'SUBMITTED', toStatus: 'UNDER_REVIEW' });

  expect((await queueRow(officer)).canAct).toBe(true);
  expect((await queueRow(officer2)).canAct).toBe(false);   // officer 2 still sees it, but can't act
  const act = await request(app).patch(`/api/applications/${caseA.id}/status`).set('Authorization', officer2).send({ action: 'APPROVE' });
  expect(act.status).toBe(403);
  expect(act.body.message).toMatch(/assigned to another case officer/);
});

test('reassigning keeps the status, moves the case and writes REASSIGNED', async () => {
  const res = await request(app).patch(`/api/applications/${caseA.id}/assign`).set('Authorization', admin).send({ officerId: officer2User.id });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('UNDER_REVIEW');
  expect(res.body.data.history.at(-1)).toMatchObject({ action: 'REASSIGNED', comment: `Reassigned from Test Officer to ${officer2User.name}` });
  expect((await queueRow(officer)).canAct).toBe(false);
  expect((await queueRow(officer2)).canAct).toBe(true);
});

test('finished cases cannot be assigned', async () => {
  await prisma.application.update({ where: { id: caseA.id }, data: { status: 'REJECTED' } });
  const res = await request(app).patch(`/api/applications/${caseA.id}/assign`).set('Authorization', admin).send({ officerId: officerUser.id });
  expect(res.status).toBe(409);
});
