// Migration 11, soft delete for services (D16, issue #62), and migration 12, form_versions (D4, issue #59).
// Needs the Docker database running and seeded.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');

const login = async (email) => {
  const door = email.startsWith('citizen') ? '/api/auth/login' : '/api/auth/staff/login';
  return 'Bearer ' + (await request(app).post(door).send({ email, password: 'Password123!' })).body.data.token;
};

let admin, officer, citizen, adminUser, officerUser, citizenUser;
const madeSlugs = [];

const form = (title) => ({ version: 1, steps: [{ id: 'about', title: 'About', fields: [{ name: 'title', type: 'text', label: title, required: true }] }] });

// A service made through the builder, as an admin does
async function newService(isPublished = true) {
  const slug = `jest-fv-${Date.now()}-${madeSlugs.length}`;
  madeSlugs.push(slug);
  const res = await request(app).post('/api/services').set('Authorization', admin).send({
    name: 'Jest Versions', slug, fee: 0, isPublished,
    workflowSteps: [{ name: 'Officer Review', roleRequired: 'OFFICER' }],
    formSchema: form('Title'),
  });
  expect(res.status).toBe(201);
  return res.body.data;
}

const versions = (id, token = admin) => request(app).get(`/api/services/${id}/form-versions`).set('Authorization', token);
const propose = (id, formSchema, token = officer) =>
  request(app).post(`/api/services/${id}/form-versions`).set('Authorization', token).send({ formSchema });
const decide = (id, version, what, token = admin) =>
  request(app).patch(`/api/services/${id}/form-versions/${version}/${what}`).set('Authorization', token);

beforeAll(async () => {
  [admin, officer, citizen] = await Promise.all(['admin', 'officer', 'citizen'].map((r) => login(`${r}@mca.test`)));
  [adminUser, officerUser, citizenUser] = await Promise.all(['admin', 'officer', 'citizen']
    .map((r) => prisma.user.findUnique({ where: { email: `${r}@mca.test` } })));
});

afterAll(async () => {
  const services = await prisma.service.findMany({ where: { slug: { in: madeSlugs } }, select: { id: true } });
  const ids = services.map((s) => s.id);
  await prisma.application.deleteMany({ where: { serviceId: { in: ids } } });
  await prisma.service.deleteMany({ where: { id: { in: ids } } });   // steps and versions go with them
  await prisma.$disconnect();
});

// ---------- Migration 12: form_versions (D4) ----------

test('a new service keeps its form as version 1, approved by the admin who made it', async () => {
  const s = await newService();
  const res = await versions(s.id);
  expect(res.status).toBe(200);
  expect(res.body.data).toEqual([expect.objectContaining({
    version: 1, status: 'APPROVED', changedBy: { id: adminUser.id, name: adminUser.name }, approvedBy: { id: adminUser.id, name: adminUser.name },
  })]);
});

test('a case officer proposes a change; it waits, then goes live only when the admin approves it', async () => {
  const s = await newService();
  let res = await propose(s.id, form('Project title'));
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ version: 2, status: 'PENDING_APPROVAL', changedBy: { id: officerUser.id } });

  // Not live yet: the public form is still version 1
  let live = await request(app).get(`/api/services/${s.slug}`);
  expect(live.body.data.formSchema.steps[0].fields[0].label).toBe('Title');

  // Only one change waits at a time
  res = await propose(s.id, form('Another title'));
  expect(res.status).toBe(409);

  // Officers and citizens can't approve; the admin can
  expect((await decide(s.id, 2, 'approve', officer)).status).toBe(403);
  expect((await decide(s.id, 2, 'approve', citizen)).status).toBe(403);
  res = await decide(s.id, 2, 'approve');
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ version: 2, status: 'APPROVED', approvedBy: { id: adminUser.id } });

  live = await request(app).get(`/api/services/${s.slug}`);
  expect(live.body.data.formSchema).toMatchObject({ version: 2 });
  expect(live.body.data.formSchema.steps[0].fields[0].label).toBe('Project title');

  // Deciding it twice: 409
  expect((await decide(s.id, 2, 'approve')).status).toBe(409);
});

test('the admin can return a change to draft: it never goes live', async () => {
  const s = await newService();
  await propose(s.id, form('Rejected title'));
  const res = await decide(s.id, 2, 'return');
  expect(res.status).toBe(200);
  expect(res.body.data.status).toBe('DRAFT');
  const live = await request(app).get(`/api/services/${s.slug}`);
  expect(live.body.data.formSchema.version).toBe(1);
  // Returned, so a new change may be proposed (version 3)
  expect((await propose(s.id, form('Better title'))).body.data.version).toBe(3);
});

test('a proposal is checked like a form in the builder; citizens can\'t propose', async () => {
  const s = await newService();
  expect((await propose(s.id, { version: 1, steps: [] })).status).toBe(400);
  expect((await propose(s.id, form('Title'))).status).toBe(400);   // same as the live form
  expect((await propose(s.id, form('X'), citizen)).status).toBe(403);
  expect((await propose(999999, form('X'))).status).toBe(404);
});

test('an admin\'s own edit in the builder is kept as the next approved version', async () => {
  const s = await newService();
  const body = {
    name: 'Jest Versions', slug: s.slug, fee: 0, isPublished: true,
    workflowSteps: [{ name: 'Officer Review', roleRequired: 'OFFICER' }],
  };
  let res = await request(app).put(`/api/services/${s.id}`).set('Authorization', admin).send({ ...body, formSchema: form('Edited by admin') });
  expect(res.status).toBe(200);
  expect(res.body.data.formSchema.version).toBe(2);

  // Saving without changing the form adds no version
  res = await request(app).put(`/api/services/${s.id}`).set('Authorization', admin).send({ ...body, name: 'Renamed', formSchema: form('Edited by admin') });
  expect(res.status).toBe(200);
  expect((await versions(s.id)).body.data.map((v) => [v.version, v.status])).toEqual([[2, 'APPROVED'], [1, 'APPROVED']]);
});

test('an application keeps the form version it started on', async () => {
  const s = await newService();
  const res = await request(app).post('/api/applications').set('Authorization', citizen)
    .send({ serviceSlug: s.slug, formData: { title: 'First' } });
  expect(res.status).toBe(201);
  await propose(s.id, form('Changed later'));
  await decide(s.id, 2, 'approve');
  const saved = await prisma.application.findUnique({ where: { id: res.body.data.id } });
  expect(saved.formVersion).toBe(1);   // still the version it was submitted on
  const kept = await prisma.formVersion.findUnique({ where: { serviceId_version: { serviceId: s.id, version: 1 } } });
  expect(kept.formSchema.steps[0].fields[0].label).toBe('Title');
});

// ---------- Migration 11: soft delete for services (D16) ----------

test('deleting a service with applications hides it and keeps every row', async () => {
  const s = await newService();
  const submitted = await request(app).post('/api/applications').set('Authorization', citizen)
    .send({ serviceSlug: s.slug, formData: { title: 'Keep me' } });
  expect(submitted.status).toBe(201);

  expect((await request(app).delete(`/api/services/${s.id}`).set('Authorization', officer)).status).toBe(403);
  const res = await request(app).delete(`/api/services/${s.id}`).set('Authorization', admin);
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ deleted: 'hidden', applications: 1 });

  const row = await prisma.service.findUnique({ where: { id: s.id } });
  expect(row.deletedAt).toBeInstanceOf(Date);
  expect(row.isPublished).toBe(false);
  expect(await prisma.application.count({ where: { serviceId: s.id } })).toBe(1);   // kept

  // Gone everywhere it's offered
  expect((await request(app).get('/api/services')).body.data.find((x) => x.id === s.id)).toBeUndefined();
  expect((await request(app).get(`/api/services/${s.slug}`)).status).toBe(404);
  expect((await request(app).get('/api/admin/services').set('Authorization', admin)).body.data.find((x) => x.id === s.id)).toBeUndefined();
  const again = await request(app).post('/api/applications').set('Authorization', citizen).send({ serviceSlug: s.slug, formData: { title: 'No' } });
  expect(again.status).toBe(404);
  expect((await request(app).delete(`/api/services/${s.id}`).set('Authorization', admin)).status).toBe(404);   // already deleted

  // The citizen still sees their own application
  const mine = await request(app).get(`/api/applications/${submitted.body.data.referenceNo}`).set('Authorization', citizen);
  expect(mine.status).toBe(200);
});

test('deleting a service nobody applied for removes it for real, with its steps and versions', async () => {
  const s = await newService(false);
  const res = await request(app).delete(`/api/services/${s.id}`).set('Authorization', admin);
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ deleted: 'removed', applications: 0 });
  expect(await prisma.service.findUnique({ where: { id: s.id } })).toBeNull();
  expect(await prisma.formVersion.count({ where: { serviceId: s.id } })).toBe(0);
  expect(await prisma.workflowStep.count({ where: { serviceId: s.id } })).toBe(0);
});
