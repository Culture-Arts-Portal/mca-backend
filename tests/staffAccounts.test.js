// Staff accounts: only administrators create case officers and administrators.
// Uses the seeded test users (npx prisma db seed). Needs the Docker database running.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const password = 'Password123!';
const staffDoor = async (email) =>
  'Bearer ' + (await request(app).post('/api/auth/staff/login').send({ email, password })).body.data.token;
const newEmail = `jest-staff-${Date.now()}@mca.test`;
let admin, officer;

beforeAll(async () => {
  admin = await staffDoor('admin@mca.test');
  officer = await staffDoor('officer@mca.test');
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: 'jest-staff-' } } });
  await prisma.$disconnect();
});

const body = { name: 'Jest Case Officer', email: newEmail, phone: '+260970000123', role: 'OFFICER', password: 'TempPass2026!' };

test('only administrators can list or create staff', async () => {
  expect((await request(app).get('/api/admin/staff').set('Authorization', officer)).status).toBe(403);
  expect((await request(app).post('/api/admin/staff').set('Authorization', officer).send(body)).status).toBe(403);
  expect((await request(app).post('/api/admin/staff').send(body)).status).toBe(401);
});

test('an administrator creates a case officer, who can then sign in at the staff door only', async () => {
  const res = await request(app).post('/api/admin/staff').set('Authorization', admin).send(body);
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ name: 'Jest Case Officer', email: newEmail, phone: '0970000123', role: 'OFFICER' });
  expect(res.body.data.passwordHash).toBeUndefined();

  const staff = await request(app).post('/api/auth/staff/login').send({ email: newEmail, password: 'TempPass2026!' });
  expect(staff.status).toBe(200);
  const citizenDoor = await request(app).post('/api/auth/login').send({ email: newEmail, password: 'TempPass2026!' });
  expect(citizenDoor.status).toBe(403);

  const list = await request(app).get('/api/admin/staff').set('Authorization', admin);
  expect(list.body.data.map((u) => u.email)).toContain(newEmail);
  expect(list.body.data.every((u) => u.role !== 'CITIZEN')).toBe(true);
});

test('bad input and duplicate emails are refused', async () => {
  expect((await request(app).post('/api/admin/staff').set('Authorization', admin).send({ ...body, role: 'CITIZEN' })).status).toBe(400);
  expect((await request(app).post('/api/admin/staff').set('Authorization', admin).send({ ...body, password: 'short' })).status).toBe(400);
  expect((await request(app).post('/api/admin/staff').set('Authorization', admin).send(body)).status).toBe(409);
});

test('roles can be changed, but not your own', async () => {
  const user = await prisma.user.findUnique({ where: { email: newEmail } });
  let res = await request(app).patch(`/api/admin/staff/${user.id}`).set('Authorization', admin).send({ role: 'ADMIN' });
  expect(res.status).toBe(200);
  expect(res.body.data.role).toBe('ADMIN');

  const me = await prisma.user.findUnique({ where: { email: 'admin@mca.test' } });
  res = await request(app).patch(`/api/admin/staff/${me.id}`).set('Authorization', admin).send({ role: 'OFFICER' });
  expect(res.status).toBe(400);

  const citizen = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  res = await request(app).patch(`/api/admin/staff/${citizen.id}`).set('Authorization', admin).send({ role: 'OFFICER' });
  expect(res.status).toBe(404);   // citizens can't be turned into staff from here
});
