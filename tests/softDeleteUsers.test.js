// Soft-deleted users (users.deleted_at set): they can't log in, their token stops working on /me,
// they leave the staff list, and they can't be assigned cases.
// Needs the Docker database running (uses DATABASE_URL from .env).
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const { signToken } = require('../src/modules/auth/auth.service');
const applications = require('../src/modules/applications/applications.service');

const stamp = Date.now();
const password = 'Password123!';
const citizenEmail = `jest-softdel-citizen-${stamp}@example.com`;
const officerEmail = `jest-softdel-officer-${stamp}@example.com`;
const adminEmail = `jest-softdel-admin-${stamp}@example.com`;
const WRONG = { success: false, data: null, message: 'Email or password is incorrect' };

let citizen, officer, admin;

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(password, 4);   // low cost: test speed only
  citizen = await prisma.user.create({ data: { name: 'Gone Citizen', email: citizenEmail, passwordHash } });
  officer = await prisma.user.create({ data: { name: 'Gone Officer', email: officerEmail, passwordHash, role: 'OFFICER' } });
  admin = await prisma.user.create({ data: { name: 'Live Admin', email: adminEmail, passwordHash, role: 'ADMIN' } });
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { in: [citizenEmail, officerEmail, adminEmail] } } });
  await prisma.$disconnect();
});

test('a live account logs in, and its token works on /me', async () => {
  const res = await request(app).post('/api/auth/login').send({ email: citizenEmail, password });
  expect(res.status).toBe(200);

  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.data.token}`);
  expect(me.status).toBe(200);
  expect(me.body.data.user.deletedAt).toBeUndefined();
});

describe('after the accounts are deleted', () => {
  let oldToken;

  beforeAll(async () => {
    oldToken = signToken(citizen);   // a token issued before the delete
    const now = new Date();
    await prisma.user.updateMany({ where: { id: { in: [citizen.id, officer.id] } }, data: { deletedAt: now } });
  });

  test('the right password gets the same 401 as an unknown email', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: citizenEmail, password });
    expect(res.status).toBe(401);
    expect(res.body).toEqual(WRONG);
  });

  test('a deleted staff account cannot use the staff login either', async () => {
    const res = await request(app).post('/api/auth/staff/login').send({ email: officerEmail, password });
    expect(res.status).toBe(401);
    expect(res.body).toEqual(WRONG);
  });

  test('a token issued before the delete no longer works on /me', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${oldToken}`);
    expect(res.status).toBe(401);
  });

  test('the row is kept (soft delete), so history keeps its owner', async () => {
    const row = await prisma.user.findUnique({ where: { id: citizen.id } });
    expect(row).not.toBeNull();
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  test('a deleted officer is not in the staff list', async () => {
    const res = await request(app).get('/api/admin/staff').set('Authorization', `Bearer ${signToken(admin)}`);
    expect(res.status).toBe(200);
    const emails = res.body.data.map((u) => u.email);
    expect(emails).toContain(adminEmail);
    expect(emails).not.toContain(officerEmail);
  });

  test('a deleted officer can never be assigned a case (D6, changed 2 Dec: admins assign)', async () => {
    // The officer is checked before the case is looked up, so any case id will do.
    await expect(applications.assign('999999999', officer.id, { userId: admin.id, role: 'ADMIN' }))
      .rejects.toMatchObject({ status: 400, message: 'Choose an active case officer' });
  });
});
