// tests/forgotPassword.test.js
// POST /api/auth/forgot-password and /api/auth/reset-password (API.md). Needs the Docker database.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const mailer = require('../src/modules/notifications/mailer');
const env = require('../src/config/env');

const email = `jest-reset-${Date.now()}@example.com`;   // our own user
const FIRST = 'Password123!';
const SECOND = 'NewPassword456!';
const SENT = "If an account exists for this email, we've sent a link to reset the password.";
const INVALID = 'This reset link is invalid or has expired. Please ask for a new one.';

// The forgot limiter counts EVERY request (5 per hour), so this file makes exactly 5, then checks the 6th.
const forgot = (body) => request(app).post('/api/auth/forgot-password').send(body);
const reset = (body) => request(app).post('/api/auth/reset-password').send(body);

// Instead of sending, write down each email. Returns the code from the newest one.
let sendSpy;
const lastCode = () => {
  const { text } = sendSpy.mock.calls.at(-1)[0];
  return text.match(/#token=([0-9a-f]{64})/)[1];
};

beforeAll(async () => {
  await request(app).post('/api/auth/register').send({ name: 'Jest Reset', email, password: FIRST });
});

beforeEach(() => {
  sendSpy = jest.spyOn(mailer, 'sendMail').mockResolvedValue({ sent: true });
});

afterEach(() => {
  sendSpy.mockRestore();
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email } });   // its reset codes go too (onDelete: Cascade)
  await prisma.$disconnect();
});

test('an unknown email gets the same answer, and no email is sent', async () => {   // forgot #1
  const res = await forgot({ email: 'nobody-here@example.com' });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ success: true, data: null, message: SENT });
  expect(sendSpy).not.toHaveBeenCalled();
});

test('no email at all is a 400', async () => {   // forgot #2
  const res = await forgot({});
  expect(res.status).toBe(400);
  expect(res.body.message).toBe('Email is required');
});

test('the full journey: email, reset, new password works, the code works only once', async () => {   // forgot #3
  const res = await forgot({ email: `  ${email.toUpperCase()} ` });   // spaces and capitals are tidied
  expect(res.status).toBe(200);
  expect(res.body.message).toBe(SENT);

  // The email went to the right person, with a link to the frontend page.
  expect(sendSpy).toHaveBeenCalledTimes(1);
  const mail = sendSpy.mock.calls[0][0];
  expect(mail.to).toBe(email);
  expect(mail.text).toContain(`${env.passwordResetUrl}#token=`);
  const code = lastCode();

  // The database holds only the fingerprint, never the code itself.
  const row = await prisma.passwordReset.findFirst({ where: { user: { email } }, orderBy: { id: 'desc' } });
  expect(row.tokenHash).toBe(crypto.createHash('sha256').update(code).digest('hex'));
  expect(row.tokenHash).not.toBe(code);

  const ok = await reset({ token: code, newPassword: SECOND });
  expect(ok.status).toBe(200);
  expect(ok.body).toEqual({ success: true, data: null, message: 'Password reset. Please log in with your new password.' });

  expect((await request(app).post('/api/auth/login').send({ email, password: FIRST })).status).toBe(401);
  expect((await request(app).post('/api/auth/login').send({ email, password: SECOND })).status).toBe(200);

  const again = await reset({ token: code, newPassword: 'Another789!' });   // used already
  expect(again.status).toBe(400);
  expect(again.body.message).toBe(INVALID);
});

test('asking again cancels the older code', async () => {   // forgot #4 and #5
  await forgot({ email });
  const older = lastCode();
  await forgot({ email });
  const newer = lastCode();

  expect((await reset({ token: older, newPassword: 'Another789!' })).body.message).toBe(INVALID);
  expect((await reset({ token: newer, newPassword: 'Another789!' })).status).toBe(200);
});

test('an expired code, a made-up code and a weak password are refused', async () => {
  // Put an already-expired code straight into the database.
  const user = await prisma.user.findUnique({ where: { email } });
  const code = crypto.randomBytes(32).toString('hex');
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  await prisma.passwordReset.create({
    data: {
      userId: user.id,
      tokenHash: crypto.createHash('sha256').update(code).digest('hex'),
      createdAt: new Date(hourAgo.getTime() - 30 * 60 * 1000),
      expiresAt: hourAgo,
    },
  });
  expect((await reset({ token: code, newPassword: 'Another789!' })).body.message).toBe(INVALID);

  expect((await reset({ token: 'f'.repeat(64), newPassword: 'Another789!' })).body.message).toBe(INVALID);
  expect((await reset({ token: 'not-a-code', newPassword: 'Another789!' })).body.message).toBe(INVALID);
  expect((await reset({ token: code, newPassword: 'short' })).body.message)
    .toBe('New password must be 8 to 72 characters (fewer if you use emoji or accents)');
  expect((await reset({ newPassword: 'Another789!' })).body.message)
    .toBe('Token and new password are required');
});

test('the 6th forgot-password request in an hour gets 429', async () => {   // forgot #6
  const res = await forgot({ email });
  expect(res.status).toBe(429);
  expect(res.body.message).toBe('Too many requests. Please try again in an hour.');
  expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  expect(sendSpy).not.toHaveBeenCalled();   // refused before it reached our code
});