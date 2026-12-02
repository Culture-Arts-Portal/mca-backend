// GET /api/applications/:referenceNo/documents, end to end. Needs the Docker database running and seeded.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};
const strangerToken = () => 'Bearer ' + jwt.sign({ sub: '999999', role: 'CITIZEN' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });

let citizen, officer, admin, citizenUser, officerUser, service;
const madeApps = [];

beforeAll(async () => {
  [citizen, officer, admin] = await Promise.all(['citizen', 'officer', 'admin'].map((r) => login(`${r}@mca.test`)));
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
});

afterAll(async () => {
  await prisma.document.deleteMany({ where: { applicationId: { in: madeApps } } });
  await prisma.application.deleteMany({ where: { id: { in: madeApps } } });
  await prisma.$disconnect();
});

// An application with an upload and a generated GS1 (and one unattached upload that must not appear)
async function applicationWithDocs({ assignedOfficerId = officerUser.id } = {}) {
  const application = await prisma.application.create({
    data: { referenceNo: `JEST-LIST-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'UNDER_REVIEW', assignedOfficerId },
  });
  madeApps.push(application.id);
  const doc = (data) => prisma.document.create({
    data: { userId: citizenUser.id, mimeType: 'application/pdf', sizeBytes: 100, filePath: `uploads/jest-list-${crypto.randomUUID()}.pdf`, ...data },
  });
  const upload = await doc({ applicationId: application.id, kind: 'UPLOAD', fieldName: 'venuePermission', originalName: 'jest-venue-letter.pdf', createdAt: new Date(Date.now() - 60000) });
  const gs1 = await doc({ applicationId: application.id, kind: 'GS1', originalName: 'GS1.pdf' });
  const loose = await doc({ kind: 'UPLOAD', fieldName: 'venuePermission', originalName: 'jest-list-loose.pdf' });
  return { application, upload, gs1, loose };
}

const list = (ref, token) => request(app).get(`/api/applications/${encodeURIComponent(ref)}/documents`).set('Authorization', token);

afterEach(async () => {
  await prisma.document.deleteMany({ where: { originalName: 'jest-list-loose.pdf' } });
});

test('the owner sees the application\'s documents, oldest first, without file paths', async () => {
  const { application, upload, gs1 } = await applicationWithDocs();
  const res = await list(application.referenceNo, citizen);

  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Documents retrieved');
  expect(res.body.data.documents.map((d) => d.id)).toEqual([upload.id, gs1.id]); // the unattached one isn't listed
  expect(res.body.data.documents[0]).toMatchObject({ kind: 'UPLOAD', fieldName: 'venuePermission', originalName: 'jest-venue-letter.pdf', mimeType: 'application/pdf' });
  expect(res.body.data.documents[1]).toMatchObject({ kind: 'GS1', fieldName: null });
  expect(JSON.stringify(res.body)).not.toContain('uploads/'); // never the stored path (A5)
});

test('the assigned case officer and admins can see them; another officer gets 403', async () => {
  const mine = await applicationWithDocs({ assignedOfficerId: officerUser.id });
  expect((await list(mine.application.referenceNo, officer)).status).toBe(200);
  expect((await list(mine.application.referenceNo, admin)).status).toBe(200);

  const notMine = await applicationWithDocs({ assignedOfficerId: null });
  const res = await list(notMine.application.referenceNo, officer);
  expect(res.status).toBe(403);
  expect(res.body.message).toBe('Only the assigned case officer can see these documents');
});

test("another citizen gets the same 404 as for an application that doesn't exist", async () => {
  const { application } = await applicationWithDocs();
  const someoneElse = await list(application.referenceNo, strangerToken());
  const missing = await list('MCA-1999-99999', citizen);
  expect(someoneElse.status).toBe(404);
  expect(missing.status).toBe(404);
  expect(someoneElse.body).toEqual({ success: false, data: null, message: 'Application not found' });
  expect(missing.body).toEqual(someoneElse.body);
});

test("an application with no documents gives an empty list; no login is 401", async () => {
  const application = await prisma.application.create({
    data: { referenceNo: `JEST-LIST-${Date.now()}-empty`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'SUBMITTED' },
  });
  madeApps.push(application.id);
  expect((await list(application.referenceNo, citizen)).body.data.documents).toEqual([]);
  expect((await request(app).get(`/api/applications/${application.referenceNo}/documents`)).status).toBe(401);
});

test("Person 3's application routes still work beside it", async () => {
  const { application } = await applicationWithDocs();
  expect((await request(app).get(`/api/applications/${application.referenceNo}`).set('Authorization', citizen)).status).toBe(200);
  expect((await request(app).get('/api/applications/mine').set('Authorization', citizen)).status).toBe(200);
});
