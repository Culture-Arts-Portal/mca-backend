// POST /api/documents and DELETE /api/documents/:id, end to end. Needs the Docker database running
// and seeded (npx prisma db seed), like the other route tests. Files go to a temporary folder.
//
// detectFileType uses file-type, an ES module Jest can't load, so it is replaced here by a small
// stand-in that recognises the same first bytes. The real detector is used in the app.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-documents-test-'));
process.env.UPLOAD_DIR = tempDir;

jest.mock('../src/modules/documents/detectFileType', () => async (buffer) => {
  if (buffer.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (buffer[0] === 0x89 && buffer.subarray(1, 4).toString() === 'PNG') return 'image/png';
  return null;
});

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const PDF = Buffer.from('%PDF-1.7 test venue letter');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};

let citizen, officer, admin, citizenUser, officerUser;
const upload = (token) => request(app).post('/api/documents').set('Authorization', token);

beforeAll(async () => {
  [citizen, officer, admin] = await Promise.all([login('citizen@mca.test'), login('officer@mca.test'), login('admin@mca.test')]);
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
});

afterAll(async () => {
  // Every file these tests upload is named "jest-...", so their rows are easy to find and remove
  await prisma.document.deleteMany({ where: { originalName: { startsWith: 'jest-' } } });
  await prisma.application.deleteMany({ where: { referenceNo: { startsWith: 'JEST-DOC-' } } });
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('uploading needs a citizen login', async () => {
  expect((await request(app).post('/api/documents')).status).toBe(401);
  const res = await upload(officer).field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission').attach('files', PDF, 'jest-letter.pdf');
  expect(res.status).toBe(403);
  expect(res.body.message).toBe('Only citizens can upload application files');
});

test('a PDF for venuePermission is saved under a random name and owned by the citizen', async () => {
  const res = await upload(citizen)
    .field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission')
    .attach('files', PDF, 'jest-venue-letter.pdf');

  expect(res.status).toBe(201);
  expect(res.body.message).toBe('File uploaded');
  const [doc] = res.body.data.documents;
  expect(doc).toMatchObject({ kind: 'UPLOAD', fieldName: 'venuePermission', originalName: 'jest-venue-letter.pdf', mimeType: 'application/pdf', sizeBytes: PDF.length });
  expect(doc).not.toHaveProperty('filePath'); // never shown (A5)

  const row = await prisma.document.findUnique({ where: { id: doc.id } });
  expect(row.userId).toBe(citizenUser.id);
  expect(row.applicationId).toBeNull(); // linked on submit
  expect(row.filePath).toMatch(/^uploads\/[0-9a-f-]{36}\.pdf$/);
  expect(fs.readFileSync(path.join(tempDir, row.filePath))).toEqual(PDF);
});

test('several files at once for a field that allows them', async () => {
  const res = await upload(citizen)
    .field('serviceSlug', 'event-permit').field('fieldName', 'workPermits')
    .attach('files', PDF, 'jest-permit-1.pdf').attach('files', PNG, 'jest-permit-2.png');

  expect(res.status).toBe(201);
  expect(res.body.message).toBe('Files uploaded');
  expect(res.body.data.documents.map((d) => d.mimeType)).toEqual(['application/pdf', 'image/png']);
});

test('the file name a citizen sends is cleaned (no folders)', async () => {
  const res = await upload(citizen)
    .field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission')
    .attach('files', PDF, '../../jest-escape.pdf');
  expect(res.status).toBe(201);
  expect(res.body.data.documents[0].originalName).toBe('jest-escape.pdf');
});

test('a file whose content is not allowed is refused, whatever its name', async () => {
  const res = await upload(citizen)
    .field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission')
    .attach('files', Buffer.from('MZ this is a program'), 'jest-letter.pdf');
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/must be a .*PDF.* file/);
});

test('missing or wrong service and field are refused', async () => {
  const pdf = (req) => req.attach('files', PDF, 'jest-x.pdf');
  expect((await pdf(upload(citizen).field('fieldName', 'venuePermission'))).body.message).toBe('serviceSlug is required');
  expect((await pdf(upload(citizen).field('serviceSlug', 'event-permit'))).body.message).toBe('fieldName is required');

  const unknown = await pdf(upload(citizen).field('serviceSlug', 'no-such-service').field('fieldName', 'venuePermission'));
  expect(unknown.status).toBe(404);

  const notFile = await pdf(upload(citizen).field('serviceSlug', 'event-permit').field('fieldName', 'eventName'));
  expect(notFile.status).toBe(400);
  expect(notFile.body.message).toBe('eventName is not a file field of this service');
});

test('no file at all is refused', async () => {
  const res = await upload(citizen).field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission');
  expect(res.status).toBe(400);
  expect(res.body.message).toBe('Choose a file to upload');
});

test('the owner can remove an unattached upload: row and file are gone', async () => {
  const up = await upload(citizen).field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission').attach('files', PDF, 'jest-remove.pdf');
  const { id } = up.body.data.documents[0];
  const { filePath } = await prisma.document.findUnique({ where: { id } });

  const res = await request(app).delete(`/api/documents/${id}`).set('Authorization', citizen);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ success: true, data: null, message: 'File removed' });
  expect(await prisma.document.findUnique({ where: { id } })).toBeNull();
  expect(fs.existsSync(path.join(tempDir, filePath))).toBe(false);
});

test("someone else's file is a 404, not a 403", async () => {
  const other = await prisma.document.create({
    data: { userId: officerUser.id, kind: 'UPLOAD', fieldName: 'venuePermission', originalName: 'jest-other.pdf', mimeType: 'application/pdf', sizeBytes: 10, filePath: `uploads/jest-other-${Date.now()}.pdf` },
  });
  const res = await request(app).delete(`/api/documents/${other.id}`).set('Authorization', citizen);
  expect(res.status).toBe(404);
  expect(res.body.message).toBe('Document not found');
  await prisma.document.delete({ where: { id: other.id } });
});

test('a file that is part of an application cannot be removed (409)', async () => {
  const service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
  const application = await prisma.application.create({
    data: { referenceNo: `JEST-DOC-${Date.now()}`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'SUBMITTED' },
  });
  const attached = await prisma.document.create({
    data: { userId: citizenUser.id, applicationId: application.id, kind: 'UPLOAD', fieldName: 'venuePermission', originalName: 'jest-attached.pdf', mimeType: 'application/pdf', sizeBytes: 10, filePath: `uploads/jest-attached-${Date.now()}.pdf` },
  });

  const res = await request(app).delete(`/api/documents/${attached.id}`).set('Authorization', citizen);
  expect(res.status).toBe(409);
  expect(res.body.message).toBe("This file is part of an application and can't be removed");

  await prisma.document.delete({ where: { id: attached.id } });
  await prisma.application.delete({ where: { id: application.id } });
});

test('removing needs a login, and a nonsense id is a 404', async () => {
  expect((await request(app).delete('/api/documents/1')).status).toBe(401);
  expect((await request(app).delete('/api/documents/abc').set('Authorization', citizen)).status).toBe(404);
});

// ---------- GET /api/documents/:id (Week 3: secure download, A5) ----------

const jwt = require('jsonwebtoken');
// A citizen who owns nothing here: a valid token for a user id that has no documents
const strangerToken = () => 'Bearer ' + jwt.sign({ sub: '999999', role: 'CITIZEN' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });

const download = (id, token) => {
  const req = request(app).get(`/api/documents/${id}`).buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  return token ? req.set('Authorization', token) : req;
};

// Uploads a PDF as the citizen and returns its id; optionally attaches it to a new application
async function uploadedPdf(name, { assignedOfficerId } = {}) {
  const res = await upload(citizen).field('serviceSlug', 'event-permit').field('fieldName', 'venuePermission').attach('files', PDF, name);
  const { id } = res.body.data.documents[0];
  if (assignedOfficerId !== undefined) {
    const service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
    const application = await prisma.application.create({
      data: { referenceNo: `JEST-DOC-${Date.now()}-${Math.random()}`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'UNDER_REVIEW', assignedOfficerId },
    });
    await prisma.document.update({ where: { id }, data: { applicationId: application.id } });
  }
  return id;
}

test('the owner downloads the exact file, with safe headers', async () => {
  const id = await uploadedPdf("jest-Mwila's letter.pdf");
  const res = await download(id, citizen);

  expect(res.status).toBe(200);
  expect(res.body).toEqual(PDF);
  expect(res.headers['content-type']).toMatch(/^application\/pdf/);
  expect(res.headers['content-disposition']).toContain('attachment;');
  expect(res.headers['content-disposition']).toContain("filename*=UTF-8''jest-Mwila's%20letter.pdf");
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['cache-control']).toBe('private, no-store');
});

test("another citizen gets 404 for someone else's file", async () => {
  const id = await uploadedPdf('jest-private.pdf');
  const res = await download(id, strangerToken());
  expect(res.status).toBe(404);
  expect(JSON.parse(res.body.toString())).toEqual({ success: false, data: null, message: 'Document not found' });
});

test('the assigned case officer can download; an officer on no assigned case gets 403', async () => {
  const mine = await uploadedPdf('jest-assigned.pdf', { assignedOfficerId: officerUser.id });
  expect((await download(mine, officer)).status).toBe(200);

  const notTheirs = await uploadedPdf('jest-unassigned.pdf', { assignedOfficerId: null });
  const res = await download(notTheirs, officer);
  expect(res.status).toBe(403);
  expect(JSON.parse(res.body.toString()).message).toBe('Only the assigned case officer can open this file');

  const notSubmitted = await uploadedPdf('jest-not-submitted.pdf');
  expect((await download(notSubmitted, officer)).status).toBe(403);
});

test('an admin can download any file', async () => {
  const id = await uploadedPdf('jest-admin.pdf');
  const res = await download(id, admin);
  expect(res.status).toBe(200);
  expect(res.body).toEqual(PDF);
});

test('downloading needs a login; unknown or nonsense ids are 404', async () => {
  expect((await download(1)).status).toBe(401);
  expect((await download(999999999, citizen)).status).toBe(404);
  expect((await download('abc', citizen)).status).toBe(404);
});

test('a row whose file is missing on disk answers 404, not a crash', async () => {
  const id = await uploadedPdf('jest-missing.pdf');
  const { filePath } = await prisma.document.findUnique({ where: { id } });
  fs.rmSync(path.join(tempDir, filePath));
  jest.spyOn(console, 'error').mockImplementation(() => {});

  const res = await download(id, citizen);
  expect(res.status).toBe(404);
  expect(JSON.parse(res.body.toString()).message).toBe('Document not found');
  console.error.mockRestore();
});
