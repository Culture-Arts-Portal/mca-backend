// tests/changePassword.test.js
// PATCH /api/auth/password (API.md). Needs the Docker database running, like the other auth tests.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const email = `jest-pw-${Date.now()}@example.com`;   // our own user, so the seeded passwords never change
const FIRST = 'Password123!';
const SECOND = 'NewPassword456!';
let token;

const change = (body, auth = token) => {
  const req = request(app).patch('/api/auth/password');
  return auth ? req.set('Authorization', `Bearer ${auth}`).send(body) : req.send(body);
};

beforeAll(async () => {
  const res = await request(app).post('/api/auth/register').send({ name: 'Jest Password', email, password: FIRST });
  token = res.body.data.token;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email } });
  await prisma.$disconnect();
});

test('the right current password changes it: new token, old password stops working', async () => {
  const res = await change({ currentPassword: FIRST, newPassword: SECOND });
  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Password changed');
  expect(res.body.data.user).toMatchObject({ email, role: 'CITIZEN' });
  expect(res.body.data.user).not.toHaveProperty('passwordHash');
  token = res.body.data.token;   // the frontend saves the fresh token

  const oldLogin = await request(app).post('/api/auth/login').send({ email, password: FIRST });
  expect(oldLogin.status).toBe(401);
  const newLogin = await request(app).post('/api/auth/login').send({ email, password: SECOND });
  expect(newLogin.status).toBe(200);
});

test('each mistake gets its own 400, and the user stays logged in', async () => {
  // Each of these is a failed try for the limiter: 4 so far.
  expect((await change({ newPassword: 'Whatever123!' })).body.message)
    .toBe('Current password and new password are required');
  expect((await change({ currentPassword: SECOND, newPassword: 'short' })).body.message)
    .toBe('New password must be 8 to 72 characters (fewer if you use emoji or accents)');

  const wrong = await change({ currentPassword: 'NotMyPassword1!', newPassword: 'Another789!' });
  expect(wrong.status).toBe(400);   // 400, not 401: the frontend must not log the user out
  expect(wrong.body.message).toBe('Current password is incorrect');

  expect((await change({ currentPassword: SECOND, newPassword: SECOND })).body.message)
    .toBe('New password must be different from the current one');

  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  expect(me.status).toBe(200);   // still logged in after all those mistakes
});

test('no token gets 401 (and does not use up a try)', async () => {
  const res = await change({ currentPassword: SECOND, newPassword: 'Another789!' }, null);
  expect(res.status).toBe(401);
});

test('after 5 failed tries, the 6th gets 429, even with the right current password', async () => {
  // The test above made 4 failed tries. This is the 5th:
  expect((await change({ currentPassword: 'NotMyPassword1!', newPassword: 'Another789!' })).status).toBe(400);

  const sixth = await change({ currentPassword: SECOND, newPassword: 'Another789!' });
  expect(sixth.status).toBe(429);
  expect(sixth.body).toEqual({ success: false, data: null, message: 'Too many attempts. Please wait 15 minutes and try again.' });
});