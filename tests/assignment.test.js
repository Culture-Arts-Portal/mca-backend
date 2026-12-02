// Case assignment (D6, changed 2 Dec): an administrator assigns each case to a chosen case officer,
// and case officers only see and act on cases assigned to them. Needs the database running and seeded.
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

test('an unassigned case is visible to administrators only', async () => {
  expect(await queueIds(admin)).toContain(caseA.id);
  expect(await queueIds(officer)).not.toContain(caseA.id);
  const res = await request(app).get(`/api/applications/${caseA.referenceNo}`).set('Authorization', officer);
  expect(res.status).toBe(404);
  const act = await request(app).patch(`/api/applications/${caseA.id}/status`).set('Authorization', officer).send({ action: 'APPROVE' });
  expect(act.status).toBe(404);
});

test('only administrators assign, and only to an active case officer', async () => {
  const url = `/api/applications/${caseA.id}/assign`;
  expect((await request(app).patch(url).set('Authorization', officer).send({ officerId: officerUser.id })).status).toBe(403);
  expect((await request(app).patch(url).set('Authorization', admin).send({ officerId: citizenUser.id })).status).toBe(400);
  expect((await request(app).patch(url).set('Authorization', admin).send({ officerId: 'x' })).status).toBe(400);
});

test('assigning moves the case to UNDER_REVIEW and only that officer sees it', async () => {
  const res = await request(app).patch(`/api/applications/${caseA.id}/assign`).set('Authorization', admin).send({ officerId: officerUser.id });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ status: 'UNDER_REVIEW', assignedOfficer: { id: officerUser.id } });
  expect(res.body.data.history.at(-1)).toMatchObject({ action: 'ASSIGNED', fromStatus: 'SUBMITTED', toStatus: 'UNDER_REVIEW' });

  expect(await queueIds(officer)).toContain(caseA.id);
  expect(await queueIds(officer2)).not.toContain(caseA.id);
  const mine = (await request(app).get('/api/applications/queue').set('Authorization', officer)).body.data.find((a) => a.id === caseA.id);
  expect(mine.canAct).toBe(true);
});

test('reassigning keeps the status, moves the case and writes REASSIGNED', async () => {
  const res = await request(app).patch(`/api/applications/${caseA.id}/assign`).set('Authorization', admin).send({ officerId: officer2User.id });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('UNDER_REVIEW');
  expect(res.body.data.history.at(-1)).toMatchObject({ action: 'REASSIGNED', comment: `Reassigned from Test Officer to ${officer2User.name}` });
  expect(await queueIds(officer)).not.toContain(caseA.id);
  expect(await queueIds(officer2)).toContain(caseA.id);
});

test('finished cases cannot be assigned', async () => {
  await prisma.application.update({ where: { id: caseA.id }, data: { status: 'REJECTED' } });
  const res = await request(app).patch(`/api/applications/${caseA.id}/assign`).set('Authorization', admin).send({ officerId: officerUser.id });
  expect(res.status).toBe(409);
});
