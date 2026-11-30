// Separate doors: citizens at /api/auth/login, staff at /api/auth/staff/login.
// Uses the seeded test users (npx prisma db seed). Needs the Docker database running.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const password = 'Password123!';
afterAll(() => prisma.$disconnect());

test('officers and admins log in at the staff door', async () => {
  for (const email of ['officer@mca.test', 'admin@mca.test']) {
    const res = await request(app).post('/api/auth/staff/login').send({ email, password });
    expect(res.status).toBe(200);
    expect(res.body.data.token).toMatch(/^eyJ/);
    expect(['OFFICER', 'ADMIN']).toContain(res.body.data.user.role);
  }
});

test('a citizen is refused at the staff door with 403', async () => {
  const res = await request(app).post('/api/auth/staff/login').send({ email: 'citizen@mca.test', password });
  expect(res.status).toBe(403);
  expect(res.body).toEqual({
    success: false, data: null,
    message: 'This sign-in is for ministry staff only. Citizens log in on the main site.',
  });
});

test('staff are refused at the citizen door with 403', async () => {
  const res = await request(app).post('/api/auth/login').send({ email: 'officer@mca.test', password });
  expect(res.status).toBe(403);
  expect(res.body.message).toBe('Staff accounts sign in on the staff portal.');
});

test('a wrong password at the staff door is the same 401 as everywhere', async () => {
  const res = await request(app).post('/api/auth/staff/login').send({ email: 'citizen@mca.test', password: 'Wrong123!!' });
  expect(res.status).toBe(401);
  expect(res.body.message).toBe('Email or password is incorrect');
});
