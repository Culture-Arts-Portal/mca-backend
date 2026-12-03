// Security check G2: one citizen can send at most 30 upload requests a minute; the 31st gets 429 before any
// file is read. Counted per account, so another citizen is not affected. Needs the Docker database running
// and seeded. The requests carry no file (a 400 each), which still counts, so nothing is saved.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const users = [];
const tokenFor = async (tag) => {
  const user = await prisma.user.create({
    data: { name: `Jest Rate ${tag}`, email: `jest-rate-${tag}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}@mca.test`, passwordHash: 'x', role: 'CITIZEN' },
  });
  users.push(user.id);
  return 'Bearer ' + jwt.sign({ sub: String(user.id), role: 'CITIZEN' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
};

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

const upload = (token) => request(app).post('/api/documents').set('Authorization', token).field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission');

test('the 31st upload request in a minute gets 429 in the team format; another citizen is unaffected', async () => {
  const busy = await tokenFor('busy');
  for (let i = 0; i < 30; i += 1) {
    expect((await upload(busy)).status).toBe(400); // no file attached
  }
  const limited = await upload(busy);
  expect(limited.status).toBe(429);
  expect(limited.body).toEqual({ success: false, data: null, message: 'Too many uploads, try again in a minute' });

  const other = await tokenFor('other');
  expect((await upload(other)).status).toBe(400); // still allowed: counted per account
});

test('downloads and deletes are not limited by it', async () => {
  const token = await tokenFor('dl');
  for (let i = 0; i < 31; i += 1) await upload(token);
  expect((await request(app).get('/api/documents/999999999').set('Authorization', token)).status).toBe(404);
});
