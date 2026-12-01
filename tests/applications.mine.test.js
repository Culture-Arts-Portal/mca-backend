// GET /api/applications/mine, end to end. Needs the Docker database running and seeded
// (npx prisma db seed), like the other database tests.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

// Citizens use the citizen door, staff the staff door.
const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};

const stamp = Date.now();
const OLD = `JEST-MINE-OLD-${stamp}`;
const NEW = `JEST-MINE-NEW-${stamp}`;
const NOT_MINE = `JEST-NOT-MINE-${stamp}`;
let citizen, officer;
const made = [];

beforeAll(async () => {
  [citizen, officer] = await Promise.all([login('citizen@mca.test'), login('officer@mca.test')]);

  const me = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  const other = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  const service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });

  // Two applications for the citizen (an old one and a new one) and one for someone else.
  const make = (userId, referenceNo, createdAt) => prisma.application.create({
    data: { referenceNo, userId, serviceId: service.id, formData: {}, status: 'SUBMITTED', createdAt },
  });
  made.push(
    await make(me.id, OLD, new Date('2026-01-01T00:00:00Z')),
    await make(me.id, NEW, new Date('2026-06-01T00:00:00Z')),
    await make(other.id, NOT_MINE, new Date('2026-06-02T00:00:00Z')),
  );
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: { in: made.map((a) => a.id) } } });
  await prisma.$disconnect();
});

test('needs a login', async () => {
  const res = await request(app).get('/api/applications/mine');
  expect(res.status).toBe(401);
});

test('is for citizens only', async () => {
  const res = await request(app).get('/api/applications/mine').set('Authorization', officer);
  expect(res.status).toBe(403);
});

test('lists only my applications, newest first, in the API.md shape', async () => {
  const res = await request(app).get('/api/applications/mine').set('Authorization', citizen);

  // 200, not 404: proves /mine is matched before /:referenceNo
  expect(res.status).toBe(200);
  expect(res.body.success).toBe(true);

  const refs = res.body.data.map((a) => a.referenceNo);
  expect(refs).toContain(NEW);
  expect(refs).toContain(OLD);
  expect(refs).not.toContain(NOT_MINE);
  expect(refs.indexOf(NEW)).toBeLessThan(refs.indexOf(OLD));   // newest first

  const row = res.body.data.find((a) => a.referenceNo === NEW);
  expect(row).toMatchObject({
    status: 'SUBMITTED',
    currentStep: 1,
    service: { name: 'Event / Performance Permit', slug: 'event-permit' },
  });
  expect(Object.keys(row).sort()).toEqual(['createdAt', 'currentStep', 'id', 'referenceNo', 'service', 'status']);
});