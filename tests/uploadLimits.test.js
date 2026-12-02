// Security check G2 (cap on never-attached uploads) and G3 (7-day cleanup). Needs the Docker database
// running and seeded. Files go to a temporary folder; the type detector is a stand-in (file-type is ESM).
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-limits-test-'));
process.env.UPLOAD_DIR = tempDir;

jest.mock('../src/modules/documents/detectFileType', () => async (buffer) =>
  (buffer.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' : null));

const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const { cleanupUnattached, MAX_UNATTACHED } = require('../src/modules/documents/documents.service');

const PDF = Buffer.from('%PDF-1.7 jest limits');
const DAY = 24 * 60 * 60 * 1000;
let citizen, citizenUser, service;
const madeApps = [];

beforeAll(async () => {
  // A citizen of its own: other test files upload for the seed citizen at the same time, which would
  // change the count this test fills up to the limit
  citizenUser = await prisma.user.create({
    data: { name: 'Jest Limit Citizen', email: `jest-limit-${Date.now()}-${crypto.randomBytes(2).toString('hex')}@mca.test`, passwordHash: 'x', role: 'CITIZEN' },
  });
  citizen = 'Bearer ' + jwt.sign({ sub: String(citizenUser.id), role: 'CITIZEN' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '10m' });
  service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
});

afterAll(async () => {
  await prisma.document.deleteMany({ where: { originalName: { startsWith: 'jest-limit-' } } });
  await prisma.application.deleteMany({ where: { id: { in: madeApps } } });
  await prisma.document.deleteMany({ where: { userId: citizenUser.id } });
  await prisma.user.delete({ where: { id: citizenUser.id } });
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

// A document row (and its file on disk), made straight in the database
async function doc({ ageDays = 0, applicationId = null, kind = 'UPLOAD' } = {}) {
  const filePath = `uploads/jest-limit-${crypto.randomUUID()}.pdf`;
  fs.mkdirSync(path.join(tempDir, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(tempDir, filePath), PDF);
  return prisma.document.create({
    data: {
      userId: citizenUser.id, applicationId, kind, fieldName: 'venuePermission', originalName: 'jest-limit-file.pdf',
      mimeType: 'application/pdf', sizeBytes: PDF.length, filePath, createdAt: new Date(Date.now() - ageDays * DAY),
    },
  });
}
const exists = (d) => fs.existsSync(path.join(tempDir, d.filePath));
const upload = () => request(app).post('/api/documents').set('Authorization', citizen)
  .field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission').attach('files', PDF, 'jest-limit-upload.pdf');

test(`G2: a citizen can have at most ${MAX_UNATTACHED} uploads waiting; removing one makes room again`, async () => {
  const already = await prisma.document.count({ where: { userId: citizenUser.id, kind: 'UPLOAD', applicationId: null } });
  const filler = [];
  for (let i = already; i < MAX_UNATTACHED; i += 1) filler.push(await doc());

  const refused = await upload();
  expect(refused.status).toBe(409);
  expect(refused.body.message).toBe(`You have ${MAX_UNATTACHED} files not yet part of an application (the limit is ${MAX_UNATTACHED}). Remove some, or submit your application first.`);

  await request(app).delete(`/api/documents/${filler[0].id}`).set('Authorization', citizen);
  expect((await upload()).status).toBe(201);

  await prisma.document.deleteMany({ where: { originalName: { startsWith: 'jest-limit-' } } });
});

test('G2: files already attached to an application do not count towards the limit', async () => {
  const application = await prisma.application.create({
    data: { referenceNo: `JEST-LIMIT-${Date.now()}`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'SUBMITTED' },
  });
  madeApps.push(application.id);
  for (let i = 0; i < MAX_UNATTACHED; i += 1) await doc({ applicationId: application.id });

  expect((await upload()).status).toBe(201);
  await prisma.document.deleteMany({ where: { originalName: { startsWith: 'jest-limit-' } } });
});

test('G3: cleanup removes never-attached uploads older than 7 days (rows and files), and nothing else', async () => {
  const application = await prisma.application.create({
    data: { referenceNo: `JEST-LIMIT-${Date.now()}-c`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'SUBMITTED' },
  });
  madeApps.push(application.id);

  const oldLoose = await doc({ ageDays: 8 });
  const newLoose = await doc({ ageDays: 6 });
  const oldAttached = await doc({ ageDays: 30, applicationId: application.id });
  const oldGenerated = await doc({ ageDays: 30, applicationId: application.id, kind: 'GS1' });

  const removed = await cleanupUnattached();
  expect(removed).toBeGreaterThanOrEqual(1);

  expect(await prisma.document.findUnique({ where: { id: oldLoose.id } })).toBeNull();
  expect(exists(oldLoose)).toBe(false);

  for (const kept of [newLoose, oldAttached, oldGenerated]) {
    expect(await prisma.document.findUnique({ where: { id: kept.id } })).not.toBeNull();
    expect(exists(kept)).toBe(true);
  }
});

test('G3: running the cleanup again with nothing old to remove is fine', async () => {
  expect(await cleanupUnattached({ now: new Date(Date.now() - 365 * DAY) })).toBe(0);
});
