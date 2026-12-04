// Suspending staff accounts. Needs the database running and seeded.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const prisma = require('../src/config/db');

const password = 'Password123!';
const staffDoor = (email) => request(app).post('/api/auth/staff/login').send({ email, password });
let admin, adminUser, temp, tempToken, openCase;

beforeAll(async () => {
  admin = 'Bearer ' + (await staffDoor('admin@mca.test')).body.data.token;
  adminUser = await prisma.user.findUnique({ where: { email: 'admin@mca.test' } });
  temp = await prisma.user.create({
    data: { name: 'Jest Suspended Officer', email: `jest-suspend-${Date.now()}@mca.test`, role: 'OFFICER', passwordHash: await bcrypt.hash(password, 4) },
  });
  tempToken = 'Bearer ' + (await staffDoor(temp.email)).body.data.token;

  const citizen = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  const service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
  openCase = await prisma.application.create({
    data: { referenceNo: `JEST-SUSP-${Date.now()}`, userId: citizen.id, serviceId: service.id, formData: {}, status: 'UNDER_REVIEW', assignedOfficerId: temp.id },
  });
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: openCase.id } });
  await prisma.user.deleteMany({ where: { id: temp.id } });
  await prisma.$disconnect();
});

test('suspending an officer: their open cases go back to Unassigned', async () => {
  const res = await request(app).patch(`/api/admin/staff/${temp.id}`).set('Authorization', admin).send({ suspended: true });
  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Account suspended');
  expect(res.body.data.suspendedAt).not.toBeNull();
  expect(res.body.data.unassignedCases).toBe(1);

  const c = await prisma.application.findUnique({ where: { id: openCase.id }, include: { history: true } });
  expect(c.assignedOfficerId).toBeNull();
  expect(c.history.at(-1)).toMatchObject({ action: 'UNASSIGNED', comment: `${temp.name}'s account was suspended` });
});

test('a suspended officer cannot sign in, and their open session stops working at once', async () => {
  const login = await staffDoor(temp.email);
  expect(login.status).toBe(403);
  expect(login.body.message).toBe('This account is suspended. Contact an administrator.');
  expect((await request(app).get('/api/applications/queue').set('Authorization', tempToken)).status).toBe(401);
  expect((await request(app).get('/api/auth/me').set('Authorization', tempToken)).status).toBe(401);
});

test('restoring the account lets them sign in again', async () => {
  const res = await request(app).patch(`/api/admin/staff/${temp.id}`).set('Authorization', admin).send({ suspended: false });
  expect(res.status).toBe(200);
  expect(res.body.data.suspendedAt).toBeNull();
  expect((await staffDoor(temp.email)).status).toBe(200);
});

test('nobody can suspend themselves, and the list shows who is suspended', async () => {
  const self = await request(app).patch(`/api/admin/staff/${adminUser.id}`).set('Authorization', admin).send({ suspended: true });
  expect(self.status).toBe(400);
  const list = await request(app).get('/api/admin/staff').set('Authorization', admin);
  expect(list.body.data.find((u) => u.id === temp.id)).toHaveProperty('suspendedAt', null);
});
