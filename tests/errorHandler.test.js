// The error handler must never write personal data to the log or send it back.
// No database needed: we call the handler directly with a fake request and response.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test';
process.env.PORT = process.env.PORT || '5000';
process.env.CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:5173';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const errorHandler = require('../src/middleware/errorHandler');

// What a Prisma error looks like: the message repeats the query, with the values that were sent.
function prismaLikeError() {
  const err = new Error(
    'Invalid `prisma.user.create()` invocation:\n{ data: { email: "secret.person@example.com", phone: "0971234567", ' +
    'nrc: "123456/78/1", passwordHash: "$2b$12$abcdefghijklmnopqrstuv" } }\nUnique constraint failed'
  );
  err.name = 'PrismaClientKnownRequestError';
  err.code = 'P2002';
  return err;
}

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

const req = {
  method: 'POST',
  path: '/api/auth/register',
  body: { email: 'secret.person@example.com', password: 'Password123!' },
  headers: { authorization: 'Bearer eyJsecret.token.value' },
};
const PERSONAL = ['secret.person@example.com', '0971234567', '123456/78/1', '$2b$12$', 'Password123!', 'eyJsecret'];

let logged;
beforeEach(() => {
  logged = '';
  jest.spyOn(console, 'error').mockImplementation((...args) => { logged += args.join(' '); });
});
afterEach(() => jest.restoreAllMocks());

test('an unexpected error logs where it happened, but no personal data', () => {
  const res = fakeRes();
  errorHandler(prismaLikeError(), req, res, () => {});

  expect(logged).toContain('POST /api/auth/register');
  expect(logged).toContain('PrismaClientKnownRequestError');
  expect(logged).toContain('P2002');
  for (const value of PERSONAL) expect(logged).not.toContain(value);
});

test('the 500 answer carries no personal data either', () => {
  const res = fakeRes();
  errorHandler(prismaLikeError(), req, res, () => {});

  expect(res.statusCode).toBe(500);
  expect(res.body.success).toBe(false);
  expect(res.body.data).toBeNull();
  const sent = JSON.stringify(res.body);
  for (const value of PERSONAL) expect(sent).not.toContain(value);
});
