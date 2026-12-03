// src/modules/notifications/retryStuck.js
// Cases left at APPROVED_FOR_PAYMENT or APPROVED_FOR_ISSUANCE: their documents failed (and were rolled back)
// or the system move afterwards failed, so nothing moves them on. This runs the status hook again for
// each one, as the admin whose approval put it there (they sign the letter / GS3).
//
// Safe to run again and again: each step is all or nothing, and a step that already made its invoice
// or certificate only does the system move (issueDocuments.js).
//
// Run it with:  npm run retry:stuck   (by hand when a case is stuck, or every few minutes on a server)
const prisma = require('../../config/db');

const STUCK_STATUSES = ['APPROVED_FOR_PAYMENT', 'APPROVED_FOR_ISSUANCE'];
// A case approved a moment ago may still be in its hook: leave it alone for 5 minutes
const DEFAULT_WAIT_MS = 5 * 60 * 1000;

async function findStuck(db, { olderThanMs = DEFAULT_WAIT_MS, now = new Date() } = {}) {
  return db.application.findMany({
    where: { status: { in: STUCK_STATUSES }, updatedAt: { lt: new Date(now.getTime() - olderThanMs) } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      status: true,
      // The approval that put it at this status (the newest one), and who made it
      history: {
        where: { toStatus: { in: STUCK_STATUSES } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { fromStatus: true, toStatus: true, actor: { select: { id: true, name: true, role: true } } },
      },
    },
  });
}

// hook: the status hook (onStatusChange); passed in so tests can use a stand-in
async function retryStuck({ db = prisma, hook, olderThanMs, now } = {}) {
  const run = hook || require('./onStatusChange').onStatusChange; // loaded late: onStatusChange loads this file's neighbours
  const stuck = await findStuck(db, { olderThanMs, now });
  let retried = 0;
  let skipped = 0;
  for (const app of stuck) {
    const approval = app.history[0];
    // Without the approving admin there is nobody to sign the letter or GS3: leave it for a person to look at
    if (!approval || approval.toStatus !== app.status || !approval.actor) {
      skipped += 1;
      continue;
    }
    await run({ id: app.id }, approval.fromStatus, app.status, approval.actor, null); // never throws (the hook logs)
    retried += 1;
  }
  return { found: stuck.length, retried, skipped };
}

module.exports = { retryStuck, findStuck, STUCK_STATUSES, DEFAULT_WAIT_MS };
