// tests/rateLimits.test.js
// Rate limits on login, staff login and register (API.md, "Rate limits").
// Needs the Docker database running and seeded (npx prisma db seed), like the other auth tests.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const PASSWORD = 'Password123!';
const stamp = Date.now();   // makes every email in this run unique

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: `jest-rl-${stamp}` } } });
  await prisma.$disconnect();
});

test('the 11th failed login gets 429, even with the right password', async () => {
  for (let i = 1; i <= 10; i++) {
    const res = await request(app).post('/api/auth/login').send({ email: 'citizen@mca.test', password: 'Wrong123!!' });
    expect(res.status).toBe(401);
  }
  // The right password now, but the limit comes first, so the password is never checked.
  const res = await request(app).post('/api/auth/login').send({ email: 'citizen@mca.test', password: PASSWORD });
  expect(res.status).toBe(429);
  expect(res.body).toEqual({ success: false, data: null, message: 'Too many attempts. Please wait 15 minutes and try again.' });
  expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
});

test('successful logins do not count, and the staff door has its own counter', async () => {
  // The citizen door is blocked now (test above), but the staff door is not.
  for (let i = 1; i <= 12; i++) {
    const res = await request(app).post('/api/auth/staff/login').send({ email: 'officer@mca.test', password: PASSWORD });
    expect(res.status).toBe(200);
  }
  const wrong = await request(app).post('/api/auth/staff/login').send({ email: 'officer@mca.test', password: 'Wrong123!!' });
  expect(wrong.status).toBe(401);   // 12 successes did not use up the 10 tries
});

test('register: a rejected form does not count, and the 6th account in an hour gets 429', async () => {
  const bad = await request(app).post('/api/auth/register').send({ name: 'X' });
  expect(bad.status).toBe(400);

  for (let i = 1; i <= 5; i++) {
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Jest Rate Limit', email: `jest-rl-${stamp}-${i}@example.com`, password: PASSWORD });
    expect(res.status).toBe(201);
  }
  const sixth = await request(app).post('/api/auth/register')
    .send({ name: 'Jest Rate Limit', email: `jest-rl-${stamp}-6@example.com`, password: PASSWORD });
  expect(sixth.status).toBe(429);
  expect(sixth.body.message).toBe('Too many accounts created. Please try again in an hour.');
});