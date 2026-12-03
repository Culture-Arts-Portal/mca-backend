// End to end: one Artist Registration from upload to the public certificate check, through the real API.
//
//   upload -> submit -> officer approves -> admin approves (fee) -> invoice -> mock pay -> officer verifies
//   the payment -> admin approves issuance -> certificate + GS3 -> anyone checks the QR code
//
// Run it with:  npm run test:e2e   (plain `npx jest` skips it; see "Cleanup" below for why)
//
// Needs the Docker database running and seeded. Files go to a temporary folder; emails are captured
// (the mailer is replaced), nothing is really sent.
//
// The status hook runs AFTER each response, without being waited for (API.md), so the test waits for
// its results (status, email) with waitFor().
//
// Cleanup: signatures are append-only (migration 8), and the application, its documents and its
// certificate are held by them, so this test's rows stay in your local database (a new citizen
// jest-e2e-...@mca.test with one application), just like when you click through the app by hand.
// CI starts from an empty database each run.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-not-used-anywhere-real-123';
process.env.ENABLE_MOCK_PAYMENTS = 'true';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-e2e-test-'));
process.env.UPLOAD_DIR = tempDir;

// file-type is an ES module Jest can't load: a stand-in that knows the PDF signature (as in documents.test.js)
jest.mock('../src/modules/documents/detectFileType', () => async (buffer) =>
  (buffer.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' : null));
jest.mock('../src/modules/notifications/mailer', () => ({ sendMail: jest.fn(async () => ({ sent: true, messageId: 'jest' })) }));

const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/config/db');
const { sendMail } = require('../src/modules/notifications/mailer');

const PDF = Buffer.from('%PDF-1.7 jest end-to-end sample');

const login = async (email) =>
  'Bearer ' + (await request(app).post('/api/auth/staff/login').send({ email, password: 'Password123!' })).body.data.token;

// Polls until check() returns something truthy (the hook runs in the background)
async function waitFor(check, what, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const statusOf = async (id) => (await prisma.application.findUnique({ where: { id }, select: { status: true } })).status;
const waitForStatus = (id, status) => waitFor(async () => (await statusOf(id)) === status, `status ${status}`);
const waitForEmail = (kind) => waitFor(() => sendMail.mock.calls.map((c) => c[0]).find((m) => m.kind === kind), `the "${kind}" email`);
const fileNames = (mail) => (mail.attachments || []).map((a) => a.filename);

let citizen, citizenEmail, citizenPhone, officer, admin, officerUser;

beforeAll(async () => {
  // This test's rows can't be deleted (signatures). If a temporary officer from another test file ever
  // ended up on its case, that file could never delete the officer again.
  // So it runs on its own (npm run test:e2e, never alongside other files) and refuses to start if a
  // failed run left temporary officers behind.
  const leftovers = await prisma.user.count({ where: { role: 'OFFICER', deletedAt: null, email: { startsWith: 'jest-' } } });
  if (leftovers > 0) {
    throw new Error(`${leftovers} temporary test officer(s) (jest-...) are still active from an earlier run. Run the normal tests (npx jest) first so they clean up, or reset the local database.`);
  }

  // A new citizen of its own, registered through the API, so other test files' counts aren't affected
  citizenEmail = `jest-e2e-${Date.now()}-${crypto.randomBytes(2).toString('hex')}@mca.test`;
  citizenPhone = `+26097${String(crypto.randomInt(0, 1e7)).padStart(7, '0')}`;
  const registered = await request(app).post('/api/auth/register')
    .send({ name: 'Jest E2E Citizen', email: citizenEmail, password: 'Password123!', phone: citizenPhone });
  expect(registered.status).toBe(201);
  citizen = 'Bearer ' + registered.body.data.token;

  [officer, admin] = await Promise.all(['officer', 'admin'].map((r) => login(`${r}@mca.test`)));
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
});

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('artist registration: upload, submit, approve, pay, verify payment, issue, verify certificate', async () => {
  // ---------- 1. The citizen uploads the files the live form asks for ----------
  const service = await prisma.service.findUnique({ where: { slug: 'artist-registration' } });
  const fields = (service.formSchema.steps || []).flatMap((s) => s.fields);
  const formData = {
    registeringAs: 'individual', dateOfBirth: '1995-04-12', province: 'lusaka', district: 'Lusaka',
    address: 'Plot 12, Test Road', artForm: 'music', genre: 'Kalindula', yearsActive: '4-10', stageName: 'Jest Band',
    bio: 'A made-up band for the end-to-end test. It plays kalindula at test weddings and test festivals.',
  };
  const nrcUpload = fields.find((f) => f.name === 'nrcUpload');
  if (nrcUpload) formData.nrcUpload = nrcUpload.options[0].value; // one file
  for (const f of fields.filter((x) => x.type === 'file' && x.required)) {
    if (f.showIf && formData[f.showIf.field] !== f.showIf.equals) continue;
    const res = await request(app).post('/api/documents').set('Authorization', citizen)
      .field('serviceSlug', 'artist-registration').field('fieldName', f.name).attach('files', PDF, `jest-e2e-${f.name}.pdf`);
    expect(res.status).toBe(201);
    formData[f.name] = res.body.data.documents.map((d) => d.id);
  }

  // ---------- 2. Submit: GS1 + GS2, "application received" email ----------
  // The declaration is ticked and signed with the account's name (mca-backend #71; capitals and spaces don't matter)
  const submitted = await request(app).post('/api/applications').set('Authorization', citizen)
    .send({ serviceSlug: 'artist-registration', formData, declaration: { typedName: 'jest  e2e citizen', agreed: true } });
  expect(submitted.status).toBe(201);
  const { id, referenceNo } = submitted.body.data;
  expect(submitted.body.data.status).toBe('SUBMITTED');   // waits for an administrator to assign it (D6, changed 2 Dec)

  const received = await waitForEmail('submission-received');
  expect(received.subject).toBe(`Application ${referenceNo} received`);
  expect(fileNames(received)).toEqual([`GS2-submission-received-${referenceNo}.pdf`]);

  // The GS1 carries the citizen's signature, and its fingerprint is of the GS1 saved on disk
  const gs1 = await prisma.document.findFirst({ where: { applicationId: id, kind: 'GS1' } });
  const declared = await prisma.signature.findUnique({ where: { documentId: gs1.id } });
  expect(declared).toMatchObject({ kind: 'APPLICANT_DECLARATION', role: 'CITIZEN', typedName: 'jest e2e citizen', reason: referenceNo });
  expect(declared.sha256).toBe(crypto.createHash('sha256').update(fs.readFileSync(path.join(tempDir, gs1.filePath))).digest('hex'));

  // The administrator assigns the case to the seed officer (D6, changed 2 Dec): SUBMITTED -> UNDER_REVIEW
  const assigned = await request(app).patch(`/api/applications/${id}/assign`).set('Authorization', admin).send({ officerId: officerUser.id });
  expect(assigned.status).toBe(200);
  expect(await statusOf(id)).toBe('UNDER_REVIEW');

  // ---------- 3. The officer approves step 1, the admin approves step 2 (fee 150) ----------
  const step1 = await request(app).patch(`/api/applications/${id}/status`).set('Authorization', officer).send({ action: 'APPROVE' });
  expect(step1.status).toBe(200);
  expect(await statusOf(id)).toBe('UNDER_REVIEW');

  const step2 = await request(app).patch(`/api/applications/${id}/status`).set('Authorization', admin).send({ action: 'APPROVE' });
  expect(step2.status).toBe(200);

  // The hook makes the invoice and decision letter, then moves it to PENDING_PAYMENT, which emails them
  await waitForStatus(id, 'PENDING_PAYMENT');
  const payNow = await waitForEmail('payment-required');
  const detail = await request(app).get(`/api/applications/${encodeURIComponent(referenceNo)}`).set('Authorization', citizen);
  const [invoice] = detail.body.data.payments;
  expect(invoice).toMatchObject({ status: 'PENDING', amount: '150' });
  expect(invoice.invoiceNo).toMatch(/^INV-\d{4}-\d{5}$/);
  expect(fileNames(payNow)).toEqual([`GS2-payment-required-${referenceNo}.pdf`, `Invoice-${invoice.invoiceNo}.pdf`, `Decision-letter-${referenceNo}.pdf`]);

  // ---------- 4. The citizen pays (mock), gets a receipt ----------
  const paid = await request(app).post(`/api/payments/${invoice.id}/mock-pay`).set('Authorization', citizen).send({ method: 'MOCK' });
  expect(paid.status).toBe(200);
  expect(paid.body.data).toMatchObject({ status: 'PAID', applicationStatus: 'PAYMENT_PAID' });
  const receipt = await waitForEmail('payment-received');
  expect(fileNames(receipt)).toEqual([`Receipt-${paid.body.data.receiptNo}.pdf`]);

  // ---------- 5. Issuance waits for the officer's payment check (D12) ----------
  const tooSoon = await request(app).patch(`/api/applications/${id}/status`).set('Authorization', admin).send({ action: 'APPROVE' });
  expect(tooSoon.status).toBe(409);
  expect(tooSoon.body.message).toBe('Verify the payment first');

  const checked = await request(app).patch(`/api/payments/${invoice.id}/verify`).set('Authorization', officer);
  expect(checked.status).toBe(200);
  expect(checked.body.data.verifiedBy).toEqual({ id: officerUser.id, name: officerUser.name });

  // ---------- 6. The admin approves issuance: certificate, GS3 + letter, "permit issued" email ----------
  const issue = await request(app).patch(`/api/applications/${id}/status`).set('Authorization', admin).send({ action: 'APPROVE' });
  expect(issue.status).toBe(200);
  await waitForStatus(id, 'PERMIT_ISSUED');
  const issued = await waitForEmail('permit-issued');

  const certificate = await prisma.certificate.findUnique({ where: { applicationId: id } });
  expect(certificate.certificateNo).toMatch(/^CRT-\d{4}-\d{5}$/);
  expect(certificate.validTo.getUTCFullYear() - certificate.validFrom.getUTCFullYear()).toBe(5); // A8: 5 years
  expect(fileNames(issued)).toEqual([`GS2-permit-issued-${referenceNo}.pdf`, `GS3-${certificate.certificateNo}.pdf`, `Letter-${certificate.certificateNo}.pdf`]);

  // ---------- 7. Anyone scans the QR code: valid, signed, and the GS3 on file is the one that was signed ----------
  const check = await request(app).get(`/api/verify/${certificate.verificationCode}`);
  expect(check.status).toBe(200);
  expect(check.body.data).toMatchObject({ certificateNo: certificate.certificateNo, status: 'VALID', serviceName: service.name });
  expect(check.body.data.signature).toMatchObject({ role: 'ADMIN', fingerprintMatches: true });
  expect(check.body.data.holderName).toBe('Jest E2E Citizen');
  const page = JSON.stringify(check.body);
  expect(page).not.toContain(citizenEmail); // no email or phone on the public page
  expect(page).not.toContain(citizenPhone.slice(4));

  // ---------- 8. Everything is on file, in order, and the history tells the story ----------
  const docs = await request(app).get(`/api/applications/${encodeURIComponent(referenceNo)}/documents`).set('Authorization', citizen);
  const kinds = docs.body.data.documents.map((d) => d.kind).filter((k) => k !== 'UPLOAD');
  expect(kinds).toEqual(['GS1', 'GS2', 'LETTER', 'INVOICE', 'GS2', 'RECEIPT', 'GS3', 'LETTER', 'GS2']);

  const history = await prisma.applicationHistory.findMany({ where: { applicationId: id }, orderBy: { id: 'asc' } });
  expect(history.map((h) => h.toStatus)).toEqual([
    'SUBMITTED', 'UNDER_REVIEW', 'UNDER_REVIEW', 'APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT',
    'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', 'PERMIT_ISSUED',
  ]);

  // Four signatures: the citizen's GS1, then the admin's decision letter, GS3 and service letter
  const signatures = await prisma.signature.findMany({ where: { applicationId: id }, orderBy: { id: 'asc' } });
  expect(signatures.map((s) => [s.kind, s.role])).toEqual([
    ['APPLICANT_DECLARATION', 'CITIZEN'], ['OFFICIAL', 'ADMIN'], ['OFFICIAL', 'ADMIN'], ['OFFICIAL', 'ADMIN'],
  ]);

  // One email per citizen-facing step, all to the citizen
  expect(sendMail.mock.calls.map((c) => c[0].kind)).toEqual(['submission-received', 'payment-required', 'payment-received', 'permit-issued']);
  expect(sendMail.mock.calls.every((c) => c[0].to === citizenEmail)).toBe(true);
}, 60000);
