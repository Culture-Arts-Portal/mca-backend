// scripts/retry-stuck.js (src/modules/notifications/retryStuck.js): finds cases stuck at APPROVED_FOR_PAYMENT /
// APPROVED_FOR_ISSUANCE and runs the hook again as the admin who approved them. Needs the Docker database
// running and seeded. Runs in a rolled-back transaction with a stand-in hook, so it leaves nothing behind.
require('dotenv').config({ quiet: true });

const crypto = require('crypto');
const prisma = require('../src/config/db');
const { retryStuck, DEFAULT_WAIT_MS } = require('../src/modules/notifications/retryStuck');

let citizenUser, adminUser, officerUser, service;
beforeAll(async () => {
  citizenUser = await prisma.user.findUnique({ where: { email: 'citizen@mca.test' } });
  adminUser = await prisma.user.findUnique({ where: { email: 'admin@mca.test' } });
  officerUser = await prisma.user.findUnique({ where: { email: 'officer@mca.test' } });
  service = await prisma.service.findUnique({ where: { slug: 'event-permit' } });
});
afterAll(() => prisma.$disconnect());

class Rollback extends Error {}
async function inRollback(fn) {
  await expect(prisma.$transaction(async (tx) => { await fn(tx); throw new Rollback(); }, { timeout: 30000 }))
    .rejects.toBeInstanceOf(Rollback);
}

// An application at `status`, with the history row of the approval that put it there
async function caseAt(tx, status, { approver = adminUser, from = 'UNDER_REVIEW', history = true } = {}) {
  const app = await tx.application.create({
    data: { referenceNo: `JEST-RETRY-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`, userId: citizenUser.id, serviceId: service.id, formData: {}, status, feeAmount: '500' },
  });
  if (history) {
    await tx.applicationHistory.create({ data: { applicationId: app.id, action: 'STEP_APPROVED', fromStatus: 'SUBMITTED', toStatus: 'UNDER_REVIEW', actorId: officerUser.id } });
    await tx.applicationHistory.create({ data: { applicationId: app.id, action: status, fromStatus: from, toStatus: status, actorId: approver.id } });
  }
  return app;
}

// "Now" in the future, so the cases made just now count as older than the 5-minute wait
const later = () => new Date(Date.now() + DEFAULT_WAIT_MS + 60000);
const callsFor = (hook, ids) => hook.mock.calls.filter(([a]) => ids.includes(a.id));

test('stuck cases are run again as the approving admin; others are left alone', async () => {
  await inRollback(async (tx) => {
    const pay = await caseAt(tx, 'APPROVED_FOR_PAYMENT');
    const issue = await caseAt(tx, 'APPROVED_FOR_ISSUANCE', { from: 'PAYMENT_PAID' });
    const fine = await caseAt(tx, 'PENDING_PAYMENT', { history: false }); // not stuck: waiting for the citizen
    const hook = jest.fn(async () => {});

    await retryStuck({ db: tx, hook, now: later() });

    const mine = callsFor(hook, [pay.id, issue.id, fine.id]);
    expect(mine.map(([a, from, to, actor, comment]) => [a.id, from, to, actor.id, actor.role, comment])).toEqual([
      [pay.id, 'UNDER_REVIEW', 'APPROVED_FOR_PAYMENT', adminUser.id, 'ADMIN', null],
      [issue.id, 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', adminUser.id, 'ADMIN', null],
    ]);
  });
});

test('a case approved less than 5 minutes ago is left alone (its hook may still be running)', async () => {
  await inRollback(async (tx) => {
    const recent = await caseAt(tx, 'APPROVED_FOR_ISSUANCE');
    const hook = jest.fn(async () => {});
    await retryStuck({ db: tx, hook, now: new Date() });
    expect(callsFor(hook, [recent.id])).toEqual([]);
  });
});

test('without an approval on record it is skipped (nobody to sign), and counted as skipped', async () => {
  await inRollback(async (tx) => {
    const orphan = await caseAt(tx, 'APPROVED_FOR_ISSUANCE', { history: false });
    const hook = jest.fn(async () => {});
    const result = await retryStuck({ db: tx, hook, now: later() });
    expect(callsFor(hook, [orphan.id])).toEqual([]);
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    expect(result.found).toBeGreaterThanOrEqual(result.retried + result.skipped);
  });
});
