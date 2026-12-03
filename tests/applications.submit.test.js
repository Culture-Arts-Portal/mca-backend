// Submitting an application (POST /api/applications) after migration 3 (D2-D6).
// Needs the Docker database running and seeded (npx prisma db seed).
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

// The status hook is Person 6's: it makes and signs the GS1, and signatures can never be deleted, so a
// real hook here would leave rows these tests can't clean up. Its own tests cover it (issueDocuments.test.js).
jest.mock('../src/modules/notifications/onStatusChange', () => ({
  onStatusChange: jest.fn(async () => {}),
  SYSTEM_ACTOR: Object.freeze({ id: null, name: 'System', role: 'SYSTEM' }),
  EMAIL_FOR_STATUS: {},
}));

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const { fakeUploads, artistFiles, removeFakeUploads } = require('./helpers/uploads');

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
  nrcUpload: 'one-file', // D15 (amended): how the NRC copy is uploaded (one file, so only nrcCopy is required)
};

let citizen, citizenUser, extraOfficer;
const made = [];

// The applicant's declaration, signed with the account's name (API.md "Applicant's signature on the GS1")
const DECLARED = { typedName: 'Test Citizen', agreed: true };

// Each submit needs its own uploads: a file can only be part of one application (API.md)
const submit = async (extra = {}, declaration = DECLARED) =>
  request(app).post('/api/applications').set('Authorization', citizen)
    .send({ serviceSlug: 'artist-registration', formData: { ...answers, ...(await artistFiles(citizenUser.id)), ...extra }, declaration });

beforeAll(async () => {
  const res = await request(app).post('/api/auth/login').send({ email: 'citizen@mca.test', password: 'Password123!' });
  citizen = 'Bearer ' + res.body.data.token;
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  // A second officer, so we can see the turns change
  extraOfficer = await prisma.user.create({
    data: { name: 'Jest Officer', email: `jest-officer-${Date.now()}@mca.test`, passwordHash: 'x', role: 'OFFICER' },
  });
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: { in: made } } });
  await removeFakeUploads();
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

test('submit assigns the next officer in turn and moves it to UNDER_REVIEW (D6)', async () => {
  const first = await submit();
  const second = await submit();
  made.push(first.body.data.id, second.body.data.id);

  expect(first.body.data.status).toBe('UNDER_REVIEW');
  const [a, b] = await Promise.all([first, second].map((r) =>
    prisma.application.findUnique({ where: { id: r.body.data.id }, include: { history: { orderBy: { id: 'asc' } } } })));

  expect(a.assignedOfficerId).not.toBeNull();
  expect(b.assignedOfficerId).not.toBe(a.assignedOfficerId);   // two officers take turns
  expect(a.history.map((h) => h.action)).toEqual(['SUBMITTED', 'ASSIGNED']);
  // D7: each history row records the status before and after
  expect(a.history.map((h) => [h.fromStatus, h.toStatus])).toEqual([[null, 'SUBMITTED'], ['SUBMITTED', 'UNDER_REVIEW']]);
});

test('two submits at the same moment get different reference numbers', async () => {
  const [x, y] = await Promise.all([submit(), submit()]);
  made.push(x.body.data.id, y.body.data.id);
  expect(x.status).toBe(201);
  expect(y.status).toBe(201);
  expect(x.body.data.referenceNo).not.toBe(y.body.data.referenceNo);
});

// File fields (API.md "How a file gets onto an application")
test('the uploads are linked to the new application at submit (D10)', async () => {
  const res = await submit();
  expect(res.status).toBe(201);
  made.push(res.body.data.id);
  const docs = await prisma.document.findMany({ where: { applicationId: res.body.data.id } });
  expect(docs.map((d) => d.fieldName).sort()).toEqual(['nrcCopy', 'photo', 'workSamples']);
});

test('a required file field left empty is a 400', async () => {
  const res = await submit({ photo: [] });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/is required/);
});

test('a file that is missing or someone else\'s gets the same 400', async () => {
  const other = await prisma.user.findFirst({ where: { role: 'OFFICER' } });
  const [theirs] = await fakeUploads(other.id, 'photo');
  for (const photo of [[theirs], [99999999]]) {
    const res = await submit({ photo });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/wasn't found/);
  }
});

test('a file uploaded for a different question is a 400', async () => {
  const [nrc] = await fakeUploads(citizenUser.id, 'nrcCopy');
  const res = await submit({ photo: [nrc] });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/different question/);
});

test('a file already part of another application is a 409, and the second application is not saved', async () => {
  const first = await submit();
  made.push(first.body.data.id);
  const used = first.body.data.id && (await prisma.document.findFirst({ where: { applicationId: first.body.data.id, fieldName: 'photo' } })).id;
  const res = await submit({ photo: [used] });
  expect(res.status).toBe(409);
  // Only the first application has that photo: the second was not saved. (Not a count of all
  // applications: other test files create applications at the same time.)
  const withPhoto = await prisma.application.findMany({ where: { formData: { path: ['photo'], equals: [used] } }, select: { id: true } });
  expect(withPhoto.map((a) => a.id)).toEqual([first.body.data.id]);
});

test('more files than maxFiles is a 400', async () => {
  const res = await submit({ photo: await fakeUploads(citizenUser.id, 'photo', 2) });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/at most 1 file/);
});

// The declaration (API.md "Applicant's signature on the GS1")
test('submit needs the declaration ticked and signed with the account name', async () => {
  for (const declaration of [
    null,                                              // not sent
    { typedName: 'Test Citizen', agreed: false },       // not ticked
    { typedName: 'Test Citizen', agreed: 'true' },      // "true" as text is not a tick
    { typedName: '   ', agreed: true },                 // no name
    { typedName: 'Someone Else', agreed: true },        // not the account's name
  ]) {
    // The declaration is checked before the files are looked up, so these refused submits need no
    // real uploads (made-up ids). Real ones would count towards the 30-upload limit (uploadLimits.test.js).
    const res = await request(app).post('/api/applications').set('Authorization', citizen)
      .send({ serviceSlug: 'artist-registration', formData: { ...answers, nrcCopy: [999001], photo: [999002], workSamples: [999003] }, declaration });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Tick the declaration and type your name to submit');
  }
});

test('the typed name ignores capitals and spaces', async () => {
  const res = await submit({}, { typedName: 'test   citizen', agreed: true });
  expect(res.status).toBe(201);
  made.push(res.body.data.id);
});
