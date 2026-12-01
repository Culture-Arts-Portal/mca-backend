// src/utils/counters.js
// Hands out running numbers like MCA-2026-00001 (A2, D2).
//   - one counter per name per year, restarting at 1 each January (Lusaka time)
//   - a number is never handed out twice, even when two requests arrive at the same moment
//   - goes past 99999 (MCA-2026-100000) instead of stopping
const prisma = require('../config/db');

const NAMES = ['MCA', 'INV', 'RCP', 'CRT'];   // application, invoice, receipt, certificate

// The year in Lusaka (D17): at 23:30 UTC on 31 Dec it is already the new year in Zambia.
function lusakaYear(date = new Date()) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lusaka', year: 'numeric' }).format(date));
}

// Adds 1 to the counter and returns the new value, in ONE SQL statement.
// "INSERT ... ON CONFLICT DO UPDATE" is atomic in PostgreSQL: if two requests run it at once,
// the second waits for the first, so they always get different numbers.
// Pass a transaction client (tx) to use it inside prisma.$transaction: if the transaction
// rolls back, the number is given back too.
async function nextValue(name, year, db = prisma) {
  // Checked here (not only in nextNumber) so a typo like 'INVOICE' can't quietly start a new counter
  if (!NAMES.includes(name)) throw new Error(`Unknown counter "${name}"`);
  const rows = await db.$queryRaw`
    INSERT INTO "counters" ("name", "year", "value") VALUES (${name}, ${year}, 1)
    ON CONFLICT ("name", "year") DO UPDATE SET "value" = "counters"."value" + 1
    RETURNING "value"`;
  return rows[0].value;
}

// format('MCA', 2026, 1) -> 'MCA-2026-00001'; 100000 stays 100000 (never cut to 5 digits)
const format = (name, year, value) => `${name}-${year}-${String(value).padStart(5, '0')}`;

// nextNumber('MCA') -> 'MCA-2026-00001'
async function nextNumber(name, db = prisma) {
  const year = lusakaYear();
  return format(name, year, await nextValue(name, year, db));
}

module.exports = { nextNumber, nextValue, format, lusakaYear, NAMES };
