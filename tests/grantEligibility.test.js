// D9 (amended 2 Dec): the Arts Grant needs an artist registration at APPROVED_FOR_ISSUANCE, or at
// PERMIT_ISSUED with a certificate that is VALID and not past valid_to. 409 otherwise.
// Needs the Docker database running and seeded.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

// The status hook is Person 6's; a real one would sign GS1s, which can never be deleted.
jest.mock('../src/modules/notifications/onStatusChange', () => ({
  onStatusChange: jest.fn(async () => {}),
  SYSTEM_ACTOR: Object.freeze({ id: null, name: 'System', role: 'SYSTEM' }),
  EMAIL_FOR_STATUS: {},
}));

const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const { fakeUploads, removeFakeUploads } = require('./helpers/uploads');

const DAY = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY);
const isoDay = (d) => d.toISOString().slice(0, 10);

const NAME = 'Grant Tester';
let token, user, registration;
const grants = [];

// A complete Arts Grant form (individual, no previous grant, paid by mobile money)
async function grantAnswers() {
  return {
    applyingAs: 'individual',
    previousGrant: 'no',
    projectTitle: 'Kalindula recording',
    projectKind: 'recording-production',
    summary: 'Record a five-track kalindula EP with local musicians.',
    beneficiaries: 'Ten local musicians',
    province: 'central',
    startDate: isoDay(inDays(30)),
    endDate: isoDay(inDays(90)),
    expectedResults: 'EP released on local radio',
    budgetItems: [{ item: 'Studio time', amount: 6000 }],
    amountRequested: 5000,
    payoutMethod: 'mobile-money',
    mobileMoneyProvider: 'mtn',
    mobileMoneyNumber: '0971234567',
    detailedBudget: await fakeUploads(user.id, 'detailedBudget'),
    workPlan: await fakeUploads(user.id, 'workPlan'),
  };
}

async function applyForGrant() {
  const res = await request(app).post('/api/applications').set('Authorization', token)
    .send({ serviceSlug: 'arts-grant', formData: await grantAnswers(), declaration: { typedName: NAME, agreed: true } });
  if (res.status === 201) grants.push(res.body.data.id);
  return res;
}

// Put the citizen's registration in a given state; certificate: null, or { status, validTo }
async function registrationIs(status, certificate = null) {
  await prisma.certificate.deleteMany({ where: { applicationId: registration.id } });
  await prisma.document.deleteMany({ where: { applicationId: registration.id, kind: 'GS3' } });
  await prisma.application.update({ where: { id: registration.id }, data: { status } });
  if (!certificate) return;
  const doc = await prisma.document.create({
    data: {
      userId: user.id, applicationId: registration.id, kind: 'GS3', originalName: 'GS3.pdf',
      mimeType: 'application/pdf', sizeBytes: 1, filePath: `jest-eligibility-${crypto.randomUUID()}.pdf`,
    },
  });
  await prisma.certificate.create({
    data: {
      applicationId: registration.id, documentId: doc.id,
      certificateNo: `CRT-JEST-${crypto.randomUUID().slice(0, 8)}`, verificationCode: crypto.randomBytes(16).toString('base64url'),
      validFrom: inDays(-365), validTo: certificate.validTo, status: certificate.status,
      ...(certificate.status === 'REVOKED' && { revokedAt: new Date(), revokeReason: 'test' }),
    },
  });
}

beforeAll(async () => {
  const email = `grant.eligibility.${Date.now()}@mca.test`;
  const reg = await request(app).post('/api/auth/register').send({ name: NAME, email, phone: '0970000077', password: 'Password123!' });
  token = 'Bearer ' + reg.body.data.token;
  user = await prisma.user.findUnique({ where: { email } });
  const artist = await prisma.service.findUnique({ where: { slug: 'artist-registration' } });
  registration = await prisma.application.create({
    data: { referenceNo: `JEST-REG-${Date.now()}`, userId: user.id, serviceId: artist.id, formData: {}, status: 'UNDER_REVIEW' },
  });
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: { in: grants } } });
  await prisma.certificate.deleteMany({ where: { applicationId: registration.id } });
  await prisma.document.deleteMany({ where: { userId: user.id } });
  await prisma.application.deleteMany({ where: { id: registration.id } });
  await removeFakeUploads();
  await prisma.user.deleteMany({ where: { id: user.id } });
  await prisma.$disconnect();
});

test('no approved registration yet: 409 with the form\'s own message', async () => {
  const res = await applyForGrant();   // the registration is still UNDER_REVIEW
  expect(res.status).toBe(409);
  expect(res.body.message).toBe('Grants are only for registered artists. Register as an artist first.');
});

test('a registration approved for issuance is enough', async () => {
  await registrationIs('APPROVED_FOR_ISSUANCE');
  expect((await applyForGrant()).status).toBe(201);
});

test('an issued registration counts while its certificate is VALID and not past valid_to', async () => {
  await registrationIs('PERMIT_ISSUED', { status: 'VALID', validTo: inDays(200) });
  expect((await applyForGrant()).status).toBe(201);
});

test('an issued registration whose certificate expired or was revoked: 409, saying so', async () => {
  for (const certificate of [{ status: 'VALID', validTo: inDays(-1) }, { status: 'REVOKED', validTo: inDays(200) }]) {
    await registrationIs('PERMIT_ISSUED', certificate);
    const res = await applyForGrant();
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Your registration certificate has expired or been revoked. Renew your registration before applying.');
  }
});
