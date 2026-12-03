// Resubmitting a returned application: PUT /api/applications/:referenceNo/resubmit
// (API.md "Resubmitting a returned application"). Needs the Docker database running and seeded.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

// The status hook is Person 6's; here we only check it is called. A real one would sign GS1s,
// and signatures can never be deleted, so these tests couldn't clean up after themselves.
jest.mock('../src/modules/notifications/onStatusChange', () => ({
  onStatusChange: jest.fn(async () => {}),
  SYSTEM_ACTOR: Object.freeze({ id: null, name: 'System', role: 'SYSTEM' }),
  EMAIL_FOR_STATUS: {},
}));
const { onStatusChange } = require('../src/modules/notifications/onStatusChange');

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
};
const DECLARED = { typedName: 'Test Citizen', agreed: true };
const settle = () => new Promise((r) => setImmediate(r));

const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};

let citizen, officer, citizenUser, otherCitizen, otherUser;
const made = [];

// Submit an artist registration, then return it as an officer would (REVERTED, with a comment).
// Returns { referenceNo, id, formData, officerId }.
async function returnedApplication() {
  const files = await artistFiles(citizenUser.id);
  const res = await request(app).post('/api/applications').set('Authorization', citizen)
    .send({ serviceSlug: 'artist-registration', formData: { ...answers, ...files }, declaration: DECLARED });
  expect(res.status).toBe(201);
  made.push(res.body.data.id);
  const saved = await prisma.application.findUnique({ where: { id: res.body.data.id } });
  await prisma.application.update({
    where: { id: saved.id },
    data: {
      status: 'REVERTED',
      history: { create: { action: 'REVERTED', fromStatus: saved.status, toStatus: 'REVERTED', actorId: saved.assignedOfficerId || citizenUser.id, comment: 'Add a clearer photo' } },
    },
  });
  return { referenceNo: saved.referenceNo, id: saved.id, formData: saved.formData, officerId: saved.assignedOfficerId };
}

const resubmit = (referenceNo, body, token = citizen) =>
  request(app).put(`/api/applications/${referenceNo}/resubmit`).set('Authorization', token).send(body);

beforeAll(async () => {
  [citizen, officer] = await Promise.all([login('citizen@mca.test'), login('officer@mca.test')]);
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  const email = `resubmit.other.${Date.now()}@mca.test`;
  const reg = await request(app).post('/api/auth/register').send({ name: 'Other Citizen', email, phone: '0970000088', password: 'Password123!' });
  otherCitizen = 'Bearer ' + reg.body.data.token;
  otherUser = await prisma.user.findUnique({ where: { email } });
});

beforeEach(() => onStatusChange.mockClear());

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: { in: made } } });
  await removeFakeUploads();
  if (otherUser) await prisma.user.delete({ where: { id: otherUser.id } });
  await prisma.$disconnect();
});

test('the owner resubmits: new answers, back to step 1 with the same case officer, history and hook', async () => {
  const a = await returnedApplication();
  const formData = { ...a.formData, bio: 'Updated: I play kalindula and teach young musicians across Lusaka province.' };
  onStatusChange.mockClear();

  const res = await resubmit(a.referenceNo, { formData, declaration: DECLARED });
  expect(res.status).toBe(200);
  expect(res.body.message).toBe('Application resubmitted');
  expect(res.body.data).toMatchObject({ referenceNo: a.referenceNo, currentStep: 1, fee: '150' });

  const saved = await prisma.application.findUnique({
    where: { id: a.id }, include: { history: { orderBy: { id: 'asc' } } },
  });
  expect(saved.formData.bio).toMatch(/^Updated:/);
  expect(saved.currentStep).toBe(1);
  const last = saved.history.slice(-2).map((h) => [h.action, h.fromStatus, h.toStatus]);
  if (a.officerId) {
    expect(saved.status).toBe('UNDER_REVIEW');
    expect(saved.assignedOfficerId).toBe(a.officerId);   // back to the officer who returned it
    expect(last).toEqual([['RESUBMITTED', 'REVERTED', 'SUBMITTED'], ['ASSIGNED', 'SUBMITTED', 'UNDER_REVIEW']]);
  } else {
    expect(saved.status).toBe('SUBMITTED');
  }

  await settle();
  const first = onStatusChange.mock.calls[0];
  expect(first.slice(1, 3)).toEqual(['REVERTED', 'SUBMITTED']);
  expect(first[3]).toMatchObject({ role: 'CITIZEN' });
  expect(first[5]).toEqual({ declaration: { typedName: 'Test Citizen', agreed: true } });   // a new signed GS1
});

test('files replace per field: kept ids stay, new uploads are attached, files left out are unlinked', async () => {
  const a = await returnedApplication();
  const oldPhoto = a.formData.photo[0];
  const [newPhoto] = await fakeUploads(citizenUser.id, 'photo');

  const res = await resubmit(a.referenceNo, { formData: { ...a.formData, photo: [newPhoto] }, declaration: DECLARED });
  expect(res.status).toBe(200);

  const docs = await prisma.document.findMany({ where: { applicationId: a.id }, select: { id: true, fieldName: true } });
  const onApp = docs.map((d) => d.id);
  expect(onApp).toContain(newPhoto);
  expect(onApp).not.toContain(oldPhoto);
  for (const field of ['nrcCopy', 'workSamples']) expect(onApp).toContain(a.formData[field][0]);   // kept
  expect((await prisma.document.findUnique({ where: { id: oldPhoto } })).applicationId).toBeNull();
});

test('only while REVERTED (409); someone else\'s is 404; staff get 403', async () => {
  const a = await returnedApplication();
  const body = { formData: a.formData, declaration: DECLARED };

  expect((await resubmit(a.referenceNo, body, otherCitizen)).status).toBe(404);
  expect((await resubmit('MCA-2026-99999', body)).status).toBe(404);
  expect((await resubmit(a.referenceNo, body, officer)).status).toBe(403);

  expect((await resubmit(a.referenceNo, body)).status).toBe(200);
  const again = await resubmit(a.referenceNo, body);   // it's no longer REVERTED
  expect(again.status).toBe(409);
  expect(again.body.message).toMatch(/^Only an application returned for changes can be resubmitted/);
});

test('the same checks as a submit; a refused resubmit changes nothing', async () => {
  const a = await returnedApplication();
  const before = await prisma.application.findUnique({ where: { id: a.id } });

  let res = await resubmit(a.referenceNo, { formData: a.formData });   // no declaration
  expect(res.status).toBe(400);
  expect(res.body.message).toBe('Tick the declaration and type your name to submit');

  res = await resubmit(a.referenceNo, { formData: { ...a.formData, photo: [] }, declaration: DECLARED });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/is required/);

  const other = await returnedApplication();   // a file that belongs to another application
  res = await resubmit(a.referenceNo, { formData: { ...a.formData, photo: other.formData.photo }, declaration: DECLARED });
  expect(res.status).toBe(409);

  const after = await prisma.application.findUnique({ where: { id: a.id } });
  expect(after.status).toBe('REVERTED');
  expect(after.formData).toEqual(before.formData);
});
