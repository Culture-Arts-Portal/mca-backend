// src/modules/certificates/validity.js
// How long a GS3 is valid, per service (team lead's decision, 2 Dec 2026; updates A8):
//
//   artist-registration   5 years from the day it's issued
//   event-permit          the event itself: from its start date and time to its end date and time
//   arts-grant            the project period (startDate to endDate); 12 months from issue if none stated
//
// Dates and times in the form are Lusaka time (D17). Lusaka is UTC+2 all year (no daylight saving),
// so "2026-12-20" at "18:00" is 2026-12-20T18:00:00+02:00. Results are real moments (Date objects),
// stored as timestamptz and shown in Lusaka time by the documents and the verify page.
// Pure logic, no database (tests/validity.test.js).

const LUSAKA_OFFSET = '+02:00';

// "2026-12-20" + "18:00" -> the Date for that moment in Lusaka; null if the date is missing or invalid
function lusakaMoment(date, time = '00:00', seconds = '00') {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const hhmm = typeof time === 'string' && /^\d{2}:\d{2}$/.test(time) ? time : '00:00';
  const d = new Date(`${date}T${hhmm}:${seconds}${LUSAKA_OFFSET}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// The same calendar day N years / months later (29 Feb -> 28 Feb in a non-leap year)
function addMonths(from, months) {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

const DAY = 24 * 60 * 60 * 1000;

// { validFrom, validTo } for a certificate issued at `issuedAt`. Throws for an unknown service, so a new
// service can't silently get a certificate with a made-up validity.
function validityFor(serviceSlug, formData = {}, issuedAt = new Date()) {
  const issued = new Date(issuedAt);

  if (serviceSlug === 'artist-registration') {
    return { validFrom: issued, validTo: addMonths(issued, 60) };
  }

  if (serviceSlug === 'event-permit') {
    const from = lusakaMoment(formData.startDate, formData.startTime);
    let to = lusakaMoment(formData.endDate || formData.startDate, formData.endTime || '23:59', formData.endTime ? '00' : '59');
    if (!from || !to) throw new Error('An event permit needs the event start and end dates');
    // A one-day event that ends after midnight (e.g. 20:00 to 02:00 with the same end date) ends the next day
    if (to <= from) to = new Date(to.getTime() + DAY);
    return { validFrom: from, validTo: to };
  }

  if (serviceSlug === 'arts-grant') {
    const from = lusakaMoment(formData.startDate);
    const to = lusakaMoment(formData.endDate, '23:59', '59');
    if (from && to && to > from) return { validFrom: from, validTo: to };
    return { validFrom: issued, validTo: addMonths(issued, 12) }; // no project period stated
  }

  throw new Error(`No validity rule for service "${serviceSlug}"`);
}

module.exports = { validityFor, lusakaMoment, addMonths };
