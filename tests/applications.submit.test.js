// Submitting an application (POST /api/applications) after migration 3 (D2-D6).
// Needs the Docker database running and seeded (npx prisma db seed).
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const answers = {
  registeringAs: 'individual',
  dateOfBirth: '1995-04-12',
  province: 'lusaka',
  district: 'Lusaka',
  address: 'Plot 12, Cairo Road',
  artForm: 'music',
  genre: 'Kalindula',
  yearsActive: '4-10',
  bio: 'I play kalindula with my band at weddings and festivals across Lusaka province.',
  nrcUpload: 'one-file', // D15 (amended): how the NRC copy is uploaded; the file fields themselves aren't validated yet (D11)
};

let citizen, citizenId, extraOfficer;
const made = [];

// Artist registration needs an NRC copy, a photo and work samples. Each submit gets its own fresh
// uploads, made straight in the database (the upload endpoint has its own tests).
const makeUpload = (fieldName) => prisma.document.create({
  data: {
    userId: citizenId, fieldName, originalName: `${fieldName}.pdf`, mimeType: 'application/pdf', sizeBytes: 100,
    filePath: `uploads/jest-submit-${fieldName}-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`,
  },
});
const submit = async () => {
  const files = {};
  for (const field of ['nrcCopy', 'photo', 'workSamples']) files[field] = [(await makeUpload(field)).id];
  return request(app).post('/api/applications').set('Authorization', citizen)
    .send({ serviceSlug: 'artist-registration', formData: { ...answers, ...files } });
};

beforeAll(async () => {
  const res = await request(app).post('/api/auth/login').send({ email: 'citizen@mca.test', password: 'Password123!' });
  citizen = 'Bearer ' + res.body.data.token;
  citizenId = res.body.data.user.id;
  // A second officer (kept from the auto-assignment days; harmless)
  extraOfficer = await prisma.user.create({
    data: { name: 'Jest Officer', email: `jest-officer-${Date.now()}@mca.test`, passwordHash: 'x', role: 'OFFICER' },
  });
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: { in: made } } });
  await prisma.document.deleteMany({ where: { filePath: { startsWith: 'uploads/jest-submit-' } } });
  await prisma.user.delete({ where: { id: extraOfficer.id } });
  await prisma.$disconnect();
});

test('submit fixes the reference, fee, form version and submit time (D2-D5)', async () => {
  const res = await submit();
  expect(res.status).toBe(201);
  made.push(res.body.data.id);

  expect(res.body.data.referenceNo).toMatch(/^MCA-\d{4}-\d{5,}$/);
  const saved = await prisma.application.findUnique({ where: { id: res.body.data.id }, include: { payments: true } });
  expect(String(saved.feeAmount)).toBe('150');
  expect(saved.formVersion).toBe(1);
  expect(saved.submittedAt).toBeInstanceOf(Date);
  expect(saved.decidedAt).toBeNull();
  expect(saved.payments).toEqual([]);   // A3: the payment comes later, at APPROVED_FOR_PAYMENT
});

test('submit leaves the case SUBMITTED and unassigned, for an administrator to assign (D6, changed 2 Dec)', async () => {
  const res = await submit();
  made.push(res.body.data.id);

  expect(res.body.data.status).toBe('SUBMITTED');
  const a = await prisma.application.findUnique({ where: { id: res.body.data.id }, include: { history: { orderBy: { id: 'asc' } } } });
  expect(a.assignedOfficerId).toBeNull();
  expect(a.history.map((h) => h.action)).toEqual(['SUBMITTED']);
  // D7: each history row records the status before and after
  expect(a.history.map((h) => [h.fromStatus, h.toStatus])).toEqual([[null, 'SUBMITTED']]);
});

test('two submits at the same moment get different reference numbers', async () => {
  const [x, y] = await Promise.all([submit(), submit()]);
  made.push(x.body.data.id, y.body.data.id);
  expect(x.status).toBe(201);
  expect(y.status).toBe(201);
  expect(x.body.data.referenceNo).not.toBe(y.body.data.referenceNo);
});
