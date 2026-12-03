// Security check G6: the officer handling a citizen's Arts Grant can open, and see listed, the registration
// files the grant reuses (arts-grant form: requires.reuseDocuments), and nothing else of the registration.
// Needs the Docker database running and seeded. Files go to a temporary folder. No signatures are made,
// so everything is deleted afterwards.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-reuse-test-'));
process.env.UPLOAD_DIR = tempDir;

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const PDF = Buffer.from('%PDF-1.7 jest reuse');
let officer, officerUser, citizenUser, services;

beforeAll(async () => {
  officer = 'Bearer ' + (await request(app).post('/api/auth/staff/login').send({ email: 'officer@mca.test', password: 'Password123!' })).body.data.token;
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  services = Object.fromEntries((await prisma.service.findMany()).map((s) => [s.slug, s]));
  // A citizen of its own, so other test files' rows never mix in
  citizenUser = await prisma.user.create({
    data: { name: 'Jest Reuse Citizen', email: `jest-reuse-${Date.now()}-${crypto.randomBytes(2).toString('hex')}@mca.test`, passwordHash: 'x', role: 'CITIZEN' },
  });
});

afterAll(async () => {
  await prisma.certificate.deleteMany({ where: { application: { userId: citizenUser.id } } }); // they hold their GS3 and application
  await prisma.document.deleteMany({ where: { userId: citizenUser.id } });
  await prisma.application.deleteMany({ where: { userId: citizenUser.id } });
  await prisma.user.delete({ where: { id: citizenUser.id } });
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const ref = (tag) => `JEST-REUSE-${tag}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
const makeApp = (slug, status, assignedOfficerId = null) => prisma.application.create({
  data: { referenceNo: ref(slug.slice(0, 5)), userId: citizenUser.id, serviceId: services[slug].id, formData: {}, status, assignedOfficerId },
});
async function makeDoc(application, { kind = 'UPLOAD', fieldName = 'photo' } = {}) {
  const filePath = `uploads/jest-reuse-${crypto.randomUUID()}.pdf`;
  fs.mkdirSync(path.join(tempDir, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(tempDir, filePath), PDF);
  return prisma.document.create({
    data: {
      userId: citizenUser.id, applicationId: application.id, kind, fieldName: kind === 'UPLOAD' ? fieldName : null,
      originalName: `g6-reuse-${kind === 'UPLOAD' ? fieldName : kind}.pdf`, // not "jest-...": documents.test.js deletes those when it finishes
      mimeType: 'application/pdf', sizeBytes: PDF.length, filePath,
    },
  });
}
const DAY = 24 * 60 * 60 * 1000;
async function issuedRegistration({ status = 'VALID', validTo = new Date(Date.now() + 365 * DAY) } = {}) {
  const registration = await makeApp('artist-registration', 'PERMIT_ISSUED'); // nobody's case now
  const gs3 = await makeDoc(registration, { kind: 'GS3' });
  await prisma.certificate.create({
    data: {
      applicationId: registration.id, documentId: gs3.id, certificateNo: ref('CRT'), verificationCode: crypto.randomBytes(16).toString('base64url'),
      validFrom: new Date(Date.now() - DAY), validTo, status, ...(status === 'REVOKED' && { revokedAt: new Date(), revokeReason: 'jest' }),
    },
  });
  return registration;
}
const download = (doc) => request(app).get(`/api/documents/${doc.id}`).set('Authorization', officer);
const list = (application) => request(app).get(`/api/applications/${encodeURIComponent(application.referenceNo)}/documents`).set('Authorization', officer);

afterEach(async () => {
  await prisma.certificate.deleteMany({ where: { application: { userId: citizenUser.id } } }); // they hold their GS3 and application
  await prisma.document.deleteMany({ where: { userId: citizenUser.id } });
  await prisma.application.deleteMany({ where: { userId: citizenUser.id } });
});

test("the grant's officer can open the reused registration files, and only those", async () => {
  const registration = await issuedRegistration();
  await makeApp('arts-grant', 'UNDER_REVIEW', officerUser.id);
  const photo = await makeDoc(registration, { fieldName: 'photo' });
  const samples = await makeDoc(registration, { fieldName: 'workSamples' });
  const notReused = await makeDoc(registration, { fieldName: 'cv' }); // not in requires.reuseDocuments
  const gs1 = await makeDoc(registration, { kind: 'GS1' }); // the registration's own form (phone, email): not reused

  const ok = await download(photo);
  expect(ok.status).toBe(200);
  expect(Buffer.from(ok.body)).toEqual(PDF);
  expect((await download(samples)).status).toBe(200);

  for (const doc of [notReused, gs1]) {
    const res = await download(doc);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Only the assigned case officer can open this file');
  }
});

test('no access once the grant is decided, or when the grant is not their case', async () => {
  const registration = await issuedRegistration();
  const photo = await makeDoc(registration);

  const grant = await makeApp('arts-grant', 'REJECTED', officerUser.id);
  expect((await download(photo)).status).toBe(403);

  await prisma.application.update({ where: { id: grant.id }, data: { status: 'UNDER_REVIEW', assignedOfficerId: null } });
  expect((await download(photo)).status).toBe(403);

  await prisma.application.update({ where: { id: grant.id }, data: { assignedOfficerId: officerUser.id } });
  expect((await download(photo)).status).toBe(200); // the same file, once it is their open case
});

test('a registration that is not approved is never reused', async () => {
  const registration = await makeApp('artist-registration', 'UNDER_REVIEW');
  await makeApp('arts-grant', 'UNDER_REVIEW', officerUser.id);
  const photo = await makeDoc(registration);
  expect((await download(photo)).status).toBe(403);
});

test("the grant's documents list shows the reused files after its own, marked with the registration's reference", async () => {
  const registration = await makeApp('artist-registration', 'APPROVED_FOR_ISSUANCE');
  const grant = await makeApp('arts-grant', 'UNDER_REVIEW', officerUser.id);
  const budget = await makeDoc(grant, { fieldName: 'budgetPlan' });
  const photo = await makeDoc(registration, { fieldName: 'photo' });
  await makeDoc(registration, { fieldName: 'cv' });
  await makeDoc(registration, { kind: 'GS1' });

  const res = await list(grant);
  expect(res.status).toBe(200);
  expect(res.body.data.documents.map((d) => [d.id, d.reusedFrom])).toEqual([
    [budget.id, null],
    [photo.id, registration.referenceNo],
  ]);
  expect(JSON.stringify(res.body)).not.toContain('uploads/'); // never the stored path (A5)
});

test("other services' lists are unchanged (every document has reusedFrom: null)", async () => {
  const registration = await makeApp('artist-registration', 'UNDER_REVIEW', officerUser.id);
  const photo = await makeDoc(registration);
  const res = await list(registration);
  expect(res.body.data.documents).toEqual([expect.objectContaining({ id: photo.id, reusedFrom: null })]);
});

// D9 (amended 2 Dec): an issued registration only counts while its certificate is VALID and not expired
test('a revoked or expired registration certificate: no access, and not listed with the grant', async () => {
  for (const cert of [{ status: 'REVOKED' }, { validTo: new Date(Date.now() - DAY) }]) {
    const registration = await issuedRegistration(cert);
    const grant = await makeApp('arts-grant', 'UNDER_REVIEW', officerUser.id);
    const photo = await makeDoc(registration);

    expect((await download(photo)).status).toBe(403);
    expect((await list(grant)).body.data.documents).toEqual([]);

    await prisma.certificate.deleteMany({ where: { applicationId: registration.id } });
    await prisma.document.deleteMany({ where: { userId: citizenUser.id } });
    await prisma.application.deleteMany({ where: { userId: citizenUser.id } });
  }
});
