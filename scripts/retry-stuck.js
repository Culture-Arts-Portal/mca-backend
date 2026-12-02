// Moves on cases stuck at APPROVED_FOR_PAYMENT or APPROVED_FOR_ISSUANCE (their documents or system move failed).
// Run it:  npm run retry:stuck
// By hand when staff report a stuck case, or on a server every few minutes (cron / Task Scheduler).
// Logs only counts, never names or references (D18). Details of any failure are in the hook's own log lines.
require('dotenv').config({ quiet: true });
const prisma = require('../src/config/db');
const { retryStuck } = require('../src/modules/notifications/retryStuck');

retryStuck()
  .then(({ found, retried, skipped }) => console.log(`[retry] ${found} stuck case(s): ${retried} retried, ${skipped} skipped (no approving admin on record)`))
  .catch((err) => {
    console.error(`[retry] failed (${err.name})`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
