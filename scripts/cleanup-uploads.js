// Deletes citizens' uploads that were never attached to an application within 7 days (D10, security check G3).
// Run it once a day:  npm run cleanup:uploads
// On a server: a daily scheduled task (cron on Linux, Task Scheduler on Windows) running that command.
// Logs only the number removed, never names or paths (D18).
require('dotenv').config({ quiet: true });
const prisma = require('../src/config/db');
const { cleanupUnattached } = require('../src/modules/documents/documents.service');

cleanupUnattached()
  .then((count) => console.log(`[cleanup] removed ${count} never-attached upload(s) older than 7 days`))
  .catch((err) => {
    console.error(`[cleanup] failed (${err.name})`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
