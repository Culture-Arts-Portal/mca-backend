// Files on submit (D10, API.md "How a file gets onto an application"): uploaded files are checked
// and attached to the new application, so case officers see them. Needs the database running and seeded.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const password = 'Password123!';
const answers = {
  registeringAs: 'individual', dateOfBirth: '1995-04-12', province: 'lusaka', district: 'Lusaka',
  address: 'Plot 12, Cairo Road', artForm: 'music', genre: 'Kalindula', yearsActive: '4-10',
  bio: 'I play kalindula with my band at weddings and festivals across Lusaka province.',
  nrcUpload: 'one-file',   // the NRC as one file (nrcCopy), not front and back
};
const otherEmail = `jest-files-other-${Date.now()}@example.com`;
let citizen, citizenId, otherId, admin;
const made = [];

const upload = (userId, fieldName) => prisma.document.create({
  data: {
    userId, fieldName, originalName: `${fieldName}.pdf`, mimeType: 'application/pdf', sizeBytes: 100,
    filePath: `uploads/jest-files-${fieldName}-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`,
  },
});
const threeFiles = async (userId = citizenId) => ({
  nrcCopy: [(await upload(userId, 'nrcCopy')).id],
  photo: [(await upload(userId, 'photo')).id],
  workSamples: [(await upload(userId, 'workSamples')).id],
});
const submit = (formData) => request(app).post('/api/applications').set('Authorization', citizen)
  .send({ serviceSlug: 'artist-registration', formData });

beforeAll(async () => {
  const res = await request(app).post('/api/auth/login').send({ email: 'citizen@mca.test', password });
  citizen = 'Bearer ' + res.body.data.token;
  citizenId = res.body.data.user.id;
  otherId = (await request(app).post('/api/auth/register').send({ name: 'Other Citizen', email: otherEmail, password })).body.data.user.id;
  admin = 'Bearer ' + (await request(app).post('/api/auth/staff/login').send({ email: 'admin@mca.test', password })).body.data.token;
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: { in: made } } });
  await prisma.document.deleteMany({ where: { filePath: { startsWith: 'uploads/jest-files-' } } });
  await prisma.user.deleteMany({ where: { email: otherEmail } });
  await prisma.$disconnect();
});

test('submitted files are attached to the application and shown on the case', async () => {
  const files = await threeFiles();
  const res = await submit({ ...answers, ...files });
  expect(res.status).toBe(201);
  made.push(res.body.data.id);

  const docs = await prisma.document.findMany({ where: { applicationId: res.body.data.id } });
  expect(docs.map((d) => d.fieldName).sort()).toEqual(['nrcCopy', 'photo', 'workSamples']);
  const detail = await request(app).get(`/api/applications/${res.body.data.referenceNo}`).set('Authorization', admin);
  expect(detail.body.data.documents).toHaveLength(3);
  expect(detail.body.data.formData.nrcCopy).toEqual(files.nrcCopy);
});

test('a required file question left empty is refused', async () => {
  const files = await threeFiles();
  const res = await submit({ ...answers, ...files, photo: [] });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/is required/);
});

test("someone else's file, a file for another question, or too many files are refused, and nothing is saved", async () => {
  const before = await prisma.application.count();
  let files = await threeFiles();
  let res = await submit({ ...answers, ...files, photo: [(await upload(otherId, 'photo')).id] });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/wasn't found/);

  files = await threeFiles();
  res = await submit({ ...answers, ...files, photo: [(await upload(citizenId, 'nrcCopy')).id] });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/different question/);

  files = await threeFiles();
  res = await submit({ ...answers, ...files, nrcCopy: [files.nrcCopy[0], (await upload(citizenId, 'nrcCopy')).id] });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/at most 1 file/);

  expect(await prisma.application.count()).toBe(before);   // the transaction rolled back every time
  expect(await prisma.document.count({ where: { id: { in: files.photo } } })).toBe(1);
  expect((await prisma.document.findUnique({ where: { id: files.photo[0] } })).applicationId).toBeNull();
});

test('a file already on another application cannot be used again', async () => {
  const files = await threeFiles();
  const first = await submit({ ...answers, ...files });
  made.push(first.body.data.id);
  const again = await submit({ ...answers, ...(await threeFiles()), nrcCopy: files.nrcCopy });
  expect(again.status).toBe(409);
});
