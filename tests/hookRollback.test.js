// All or nothing (Person 3's review of #69): if a document fails half-way through a status, the hook keeps
// none of that status's rows and deletes the files it already wrote, so the step can run again
// (scripts/retry-stuck.js). Uses the real hook and the real database. Needs the Docker database running
// and seeded. The letter PDF is made to fail, AFTER the GS3, its signature and the certificate are written.
require('dotenv').config({ quiet: true });

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-rollback-test-'));
process.env.UPLOAD_DIR = tempDir;

jest.mock('../src/modules/documents/pdf/letter', () => {
  const actual = jest.requireActual('../src/modules/documents/pdf/letter');
  return { ...actual, buildLetter: jest.fn(async () => { throw new Error('the letter failed (jest)'); }) };
});
jest.mock('../src/modules/notifications/mailer', () => ({ sendMail: jest.fn(async () => ({ sent: true })) }));

const prisma = require('../src/config/db');
const { onStatusChange } = require('../src/modules/notifications/onStatusChange');

const EVENT = { eventName: 'Jest Rollback Night', venueName: 'Test Hall', district: 'Lusaka', startDate: '2027-03-01', startTime: '18:00', endDate: '2027-03-01', endTime: '22:00' };
let citizenUser, adminUser, service, errors;
const made = [];

beforeAll(async () => {
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  adminUser = await prisma.user.findUnique({ where: { email: 'admin@mca.test' } });
  service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
});
beforeEach(() => {
  errors = [];
  jest.spyOn(console, 'error').mockImplementation((m) => errors.push(m));
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  // Nothing was kept, so the applications can be deleted (no signature holds them)
  await prisma.application.deleteMany({ where: { id: { in: made } } });
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function application(status, data = {}) {
  const app = await prisma.application.create({
    data: {
      referenceNo: `JEST-RB-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, userId: citizenUser.id, serviceId: service.id,
      formData: EVENT, status, feeAmount: '500', submittedAt: new Date(), ...data,
    },
  });
  made.push(app.id);
  return app;
}
const admin = () => ({ id: adminUser.id, name: adminUser.name, role: 'ADMIN' });
const filesOnDisk = () => (fs.existsSync(path.join(tempDir, 'generated')) ? fs.readdirSync(path.join(tempDir, 'generated')) : []);

test('APPROVED_FOR_ISSUANCE: the letter fails after the GS3 -> no certificate, no documents, no signatures, no files', async () => {
  const app = await application('APPROVED_FOR_ISSUANCE');

  await expect(onStatusChange(app, 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', admin(), null)).resolves.toBeUndefined();

  expect(await prisma.certificate.count({ where: { applicationId: app.id } })).toBe(0);
  expect(await prisma.document.count({ where: { applicationId: app.id } })).toBe(0);
  expect(await prisma.signature.count({ where: { applicationId: app.id } })).toBe(0);
  expect(filesOnDisk()).toEqual([]); // the GS3 file was written, then deleted
  // It stays at APPROVED_FOR_ISSUANCE (the system move never ran), ready for retry-stuck
  expect((await prisma.application.findUnique({ where: { id: app.id } })).status).toBe('APPROVED_FOR_ISSUANCE');
  expect(errors).toEqual([`[hook] APPROVED_FOR_ISSUANCE: documents failed for application ${app.id} (Error)`]);
});

test('APPROVED_FOR_PAYMENT: the decision letter fails -> no invoice (payment row) and no files', async () => {
  const app = await application('APPROVED_FOR_PAYMENT');

  await onStatusChange(app, 'UNDER_REVIEW', 'APPROVED_FOR_PAYMENT', admin(), null);

  expect(await prisma.payment.count({ where: { applicationId: app.id } })).toBe(0);
  expect(await prisma.document.count({ where: { applicationId: app.id } })).toBe(0);
  expect(filesOnDisk()).toEqual([]);
  expect((await prisma.application.findUnique({ where: { id: app.id } })).status).toBe('APPROVED_FOR_PAYMENT');
});
