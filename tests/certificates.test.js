// Week 7: GET /api/verify/:code, PATCH /api/certificates/:id/revoke, GET /api/certificates/:id/pdf.
// Needs the Docker database running and seeded. Files go to a temporary folder.
// Signatures are append-only (migration 8), so these tests don't create any: the fingerprint check
// itself is covered in tests/certificateCheck.test.js.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-cert-test-'));
process.env.UPLOAD_DIR = tempDir;

const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const GS3 = Buffer.from('%PDF-1.7 jest GS3 certificate');
const DAY = 24 * 60 * 60 * 1000;

const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};
const strangerToken = () => 'Bearer ' + jwt.sign({ sub: '999999', role: 'CITIZEN' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });

let citizen, officer, admin, citizenUser, officerUser, service;
const made = { certificates: [], documents: [], applications: [] };

beforeAll(async () => {
  [citizen, officer, admin] = await Promise.all(['citizen', 'officer', 'admin'].map((r) => login(`${r}@mca.test`)));
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  service = await prisma.service.findUnique({ where: { slug: 'artist-registration' } });
});

afterAll(async () => {
  // Certificates point at their document and application (Restrict), so they go first
  await prisma.certificate.deleteMany({ where: { id: { in: made.certificates } } });
  await prisma.document.deleteMany({ where: { id: { in: made.documents } } });
  await prisma.application.deleteMany({ where: { id: { in: made.applications } } });
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

// An issued certificate: application (PERMIT_ISSUED) + GS3 document on disk + certificate row
async function issuedCertificate({ validFrom = new Date(Date.now() - DAY), validTo = new Date(Date.now() + 365 * DAY) } = {}) {
  const stamp = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const application = await prisma.application.create({
    data: { referenceNo: `JEST-CRT-${stamp}`, userId: citizenUser.id, serviceId: service.id, formData: {}, status: 'PERMIT_ISSUED', assignedOfficerId: officerUser.id },
  });
  made.applications.push(application.id);

  const filePath = `generated/jest-gs3-${stamp}.pdf`;
  fs.mkdirSync(path.join(tempDir, 'generated'), { recursive: true });
  fs.writeFileSync(path.join(tempDir, filePath), GS3);
  const document = await prisma.document.create({
    data: { userId: citizenUser.id, applicationId: application.id, kind: 'GS3', originalName: 'jest-GS3.pdf', mimeType: 'application/pdf', sizeBytes: GS3.length, filePath },
  });
  made.documents.push(document.id);

  const certificate = await prisma.certificate.create({
    data: {
      applicationId: application.id, documentId: document.id, certificateNo: `JEST-CRT-${stamp}`,
      verificationCode: crypto.randomBytes(16).toString('base64url'), validFrom, validTo,
    },
  });
  made.certificates.push(certificate.id);
  return certificate;
}

const verify = (code) => request(app).get(`/api/verify/${code}`);
const revoke = (id, token, body = { reason: 'Issued by mistake (jest)' }) => request(app).patch(`/api/certificates/${id}/revoke`).set('Authorization', token).send(body);
const pdf = (id, token) => request(app).get(`/api/certificates/${id}/pdf`).set('Authorization', token).buffer(true)
  .parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });

test('verify: a valid certificate shows only what a checker needs, never personal details', async () => {
  const cert = await issuedCertificate();
  const res = await verify(cert.verificationCode);

  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Certificate found');
  expect(res.body.data).toMatchObject({
    certificateNo: cert.certificateNo, serviceName: 'Artist / Creative Registration', holderName: 'Test Citizen', status: 'VALID', signature: null,
  });
  expect(Object.keys(res.body.data).sort()).toEqual(['certificateNo', 'holderName', 'issuedAt', 'serviceName', 'signature', 'status', 'validFrom', 'validTo']);
  const raw = JSON.stringify(res.body);
  expect(raw).not.toContain('citizen@mca.test');
  expect(raw).not.toContain('0970000001');
  expect(res.headers['cache-control']).toBe('no-store');
});

test('verify: EXPIRED after valid_to, NOT_YET_VALID before valid_from', async () => {
  const old = await issuedCertificate({ validFrom: new Date(Date.now() - 400 * DAY), validTo: new Date(Date.now() - DAY) });
  expect((await verify(old.verificationCode)).body.data.status).toBe('EXPIRED');

  const future = await issuedCertificate({ validFrom: new Date(Date.now() + 10 * DAY), validTo: new Date(Date.now() + 11 * DAY) });
  expect((await verify(future.verificationCode)).body.data.status).toBe('NOT_YET_VALID');
});

test('verify: an unknown or malformed code is a 404, the same message either way', async () => {
  const unknown = await verify(crypto.randomBytes(16).toString('base64url'));
  const junk = await verify('not-a-code');
  expect(unknown.status).toBe(404);
  expect(junk.status).toBe(404);
  expect(unknown.body).toEqual({ success: false, data: null, message: 'No certificate matches this code' });
  expect(junk.body).toEqual(unknown.body);
});

test('revoke: admins only, a reason is required, then verify shows REVOKED and history records it', async () => {
  const cert = await issuedCertificate();

  expect((await revoke(cert.id, citizen)).status).toBe(403);
  const asOfficer = await revoke(cert.id, officer);
  expect(asOfficer.status).toBe(403);
  expect(asOfficer.body.message).toBe('Only an admin can revoke a certificate');

  const noReason = await revoke(cert.id, admin, { reason: '   ' });
  expect(noReason.status).toBe(400);
  expect(noReason.body.message).toBe('A reason is required to revoke a certificate');

  const res = await revoke(cert.id, admin);
  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Certificate revoked');
  expect(res.body.data).toMatchObject({ status: 'REVOKED', revokeReason: 'Issued by mistake (jest)' });
  expect(res.body.data.revokedAt).toBeTruthy();

  expect((await verify(cert.verificationCode)).body.data.status).toBe('REVOKED');
  const history = await prisma.applicationHistory.findMany({ where: { applicationId: cert.applicationId } });
  expect(history).toEqual([expect.objectContaining({ action: 'CERTIFICATE_REVOKED', comment: 'Issued by mistake (jest)' })]);

  const again = await revoke(cert.id, admin);
  expect(again.status).toBe(409);
  expect(again.body.message).toBe('This certificate is already revoked');
});

test('revoke: unknown certificate is 404; a reason over 1000 characters is refused', async () => {
  expect((await revoke(999999999, admin)).status).toBe(404);
  const cert = await issuedCertificate();
  expect((await revoke(cert.id, admin, { reason: 'x'.repeat(1001) })).status).toBe(400);
});

test('GS3 PDF: the owner, the assigned officer and admins get the file; others get 404', async () => {
  const cert = await issuedCertificate();
  for (const token of [citizen, officer, admin]) {
    const res = await pdf(cert.id, token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(GS3);
    expect(res.headers['content-disposition']).toContain('attachment;');
  }
  expect((await pdf(cert.id, strangerToken())).status).toBe(404);
  expect((await request(app).get(`/api/certificates/${cert.id}/pdf`)).status).toBe(401);
});

// Keep this last: it uses up this address's verify allowance for the minute
test('verify is rate-limited: too many checks from one address get 429', async () => {
  let res;
  for (let i = 0; i < 40; i += 1) {
    res = await verify(crypto.randomBytes(16).toString('base64url'));
    if (res.status === 429) break;
  }
  expect(res.status).toBe(429);
  expect(res.body).toEqual({ success: false, data: null, message: 'Too many checks, try again later' });
});
