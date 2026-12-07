// Back office endpoints, end to end. Needs the Docker database running and seeded
// (npx prisma db seed), like the auth tests.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

// Citizens use the citizen door, staff the staff door.
const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};

let citizen, officer, admin, application;
const madeServices = [];

beforeAll(async () => {
  [citizen, officer, admin] = await Promise.all(['citizen', 'officer', 'admin'].map((r) => login(`${r}@mca.test`)));

  // Make an application straight in the database: these tests are about reviewing, not submitting.
  const user = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  const service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
  application = await prisma.application.create({
    data: {
      referenceNo: `JEST-${Date.now()}`, userId: user.id, serviceId: service.id,
      formData: { eventName: 'Jest Festival' }, status: 'SUBMITTED',
      history: { create: { action: 'SUBMITTED', actorId: user.id } },
    },
  });
  // D6 (changed 2 Dec): officers only see cases an administrator assigned to them.
  const officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  const assigned = await request(app).patch(`/api/applications/${application.id}/assign`)
    .set('Authorization', admin).send({ officerId: officerUser.id });
  if (assigned.status !== 200) throw new Error('assign failed: ' + assigned.body.message);
});

afterAll(async () => {
  await prisma.application.deleteMany({ where: { id: application.id } });   // history is deleted with it (cascade)
  await prisma.service.deleteMany({ where: { slug: { in: madeServices } } });
  await prisma.$disconnect();
});

test('the queue is for staff only', async () => {
  expect((await request(app).get('/api/applications/queue')).status).toBe(401);
  expect((await request(app).get('/api/applications/queue').set('Authorization', citizen)).status).toBe(403);

  const res = await request(app).get('/api/applications/queue?service=event-permit').set('Authorization', officer);
  expect(res.status).toBe(200);
  const row = res.body.data.find((a) => a.id === application.id);
  expect(row).toMatchObject({ status: 'UNDER_REVIEW', canAct: true, step: { order: 1, name: 'Officer Review' } });
});

test('an unknown status filter is a 400', async () => {
  const res = await request(app).get('/api/applications/queue?status=FINISHED').set('Authorization', officer);
  expect(res.status).toBe(400);
});

test('officer approves step 1, cannot approve the admin step, admin finishes it', async () => {
  const url = `/api/applications/${application.id}/status`;

  let res = await request(app).patch(url).set('Authorization', officer).send({ action: 'APPROVE' });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ status: 'UNDER_REVIEW', currentStep: 2, canAct: false });

  res = await request(app).patch(url).set('Authorization', officer).send({ action: 'APPROVE' });
  expect(res.status).toBe(403);
  expect(res.body).toEqual({ success: false, data: null, message: 'Only an admin can act on "Permit Approval"' });

  res = await request(app).patch(url).set('Authorization', admin).send({ action: 'APPROVE', comment: 'Venue checked' });
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('APPROVED_FOR_ISSUANCE');
  expect(res.body.data.history.map((h) => h.action)).toEqual(['SUBMITTED', 'ASSIGNED', 'STEP_APPROVED', 'APPROVED_FOR_ISSUANCE']);
  // D7: officer and admin decisions record the status before and after
  expect(res.body.data.history.slice(2).map((h) => [h.fromStatus, h.toStatus]))
    .toEqual([['UNDER_REVIEW', 'UNDER_REVIEW'], ['UNDER_REVIEW', 'APPROVED_FOR_ISSUANCE']]);

  res = await request(app).patch(url).set('Authorization', admin).send({ action: 'REJECT', comment: 'Too late' });
  expect(res.status).toBe(409);
});

test('the owner can see their application; other citizens get 404', async () => {
  const url = `/api/applications/${application.referenceNo}`;
  const res = await request(app).get(url).set('Authorization', citizen);
  expect(res.status).toBe(200);
  expect(res.body.data.applicant).not.toHaveProperty('passwordHash');

  const other = await request(app).post('/api/auth/register')
    .send({ name: 'Other Citizen', email: `jest-other-${Date.now()}@example.com`, password: 'Password123!' });
  const res2 = await request(app).get(url).set('Authorization', `Bearer ${other.body.data.token}`);
  expect(res2.status).toBe(404);
  await prisma.user.delete({ where: { id: other.body.data.user.id } });
});

test('admin creates, edits and lists a service; officers cannot', async () => {
  const slug = `jest-service-${Date.now()}`;
  madeServices.push(slug);
  const body = {
    name: 'Jest Service', slug, fee: 50, isPublished: false,
    workflowSteps: [{ name: 'Officer Review', roleRequired: 'OFFICER' }],
    formSchema: { version: 1, steps: [{ id: 'about', title: 'About', fields: [{ name: 'title', type: 'text', label: 'Title', required: true }] }] },
  };

  expect((await request(app).post('/api/services').set('Authorization', officer).send(body)).status).toBe(403);

  let res = await request(app).post('/api/services').set('Authorization', admin).send(body);
  expect(res.status).toBe(201);
  const id = res.body.data.id;

  res = await request(app).post('/api/services').set('Authorization', admin).send(body);
  expect(res.status).toBe(409);

  res = await request(app).put(`/api/services/${id}`).set('Authorization', admin).send({ ...body, name: 'Jest Service v2' });
  expect(res.status).toBe(200);
  expect(res.body.data.name).toBe('Jest Service v2');

  res = await request(app).get('/api/admin/services').set('Authorization', admin);
  expect(res.body.data.find((s) => s.id === id)).toMatchObject({ isPublished: false });

  // Unpublished, so the public list doesn't show it.
  res = await request(app).get('/api/services');
  expect(res.body.data.find((s) => s.id === id)).toBeUndefined();
});

test('dashboard stats count every status', async () => {
  const res = await request(app).get('/api/admin/stats').set('Authorization', admin);
  expect(res.status).toBe(200);
  expect(Object.keys(res.body.data.byStatus)).toHaveLength(10);
  expect(res.body.data.byService.length).toBeGreaterThanOrEqual(3);
  expect((await request(app).get('/api/admin/stats').set('Authorization', officer)).status).toBe(403);
});
