// src/utils/reference.js
// Makes the next application reference number for this year, e.g. MCA-2026-00001.
// Uses the counters table (migration 2), so two submits at the same moment never share a number.
// Pass the transaction client (tx) when calling it inside prisma.$transaction.
const { nextNumber } = require('./counters');

module.exports = function nextReference(db) {
  return nextNumber('MCA', db);
};
