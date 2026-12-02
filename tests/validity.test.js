// How long a GS3 is valid (src/modules/certificates/validity.js). No database needed.
const { validityFor, lusakaMoment } = require('../src/modules/certificates/validity');

const issued = new Date('2026-12-02T08:00:00Z');
const iso = (d) => d.toISOString();

test('artist registration: 5 years from the day it is issued', () => {
  const v = validityFor('artist-registration', {}, issued);
  expect(iso(v.validFrom)).toBe('2026-12-02T08:00:00.000Z');
  expect(iso(v.validTo)).toBe('2031-12-02T08:00:00.000Z');
});

test('5 years from 29 February ends on 28 February (no 29th that year)', () => {
  const v = validityFor('artist-registration', {}, new Date('2028-02-29T10:00:00Z'));
  expect(iso(v.validTo)).toBe('2033-02-28T10:00:00.000Z');
});

test('event permit: from the start date and time to the end date and time, in Lusaka time', () => {
  const v = validityFor('event-permit', { startDate: '2026-12-20', startTime: '18:00', endDate: '2026-12-21', endTime: '23:00' }, issued);
  expect(iso(v.validFrom)).toBe('2026-12-20T16:00:00.000Z'); // 18:00 Lusaka = 16:00 UTC
  expect(iso(v.validTo)).toBe('2026-12-21T21:00:00.000Z');
});

test('event permit: a one-day event that ends after midnight ends the next morning', () => {
  const v = validityFor('event-permit', { startDate: '2026-12-20', startTime: '20:00', endDate: '2026-12-20', endTime: '02:00' }, issued);
  expect(iso(v.validTo)).toBe('2026-12-21T00:00:00.000Z'); // 02:00 Lusaka on the 21st
});

test('event permit without its dates is refused (never a made-up validity)', () => {
  expect(() => validityFor('event-permit', {}, issued)).toThrow('start and end dates');
});

test('arts grant: the project period, from the start of the first day to the end of the last', () => {
  const v = validityFor('arts-grant', { startDate: '2027-01-10', endDate: '2027-06-30' }, issued);
  expect(iso(v.validFrom)).toBe('2027-01-09T22:00:00.000Z'); // 00:00 Lusaka
  expect(iso(v.validTo)).toBe('2027-06-30T21:59:59.000Z'); // 23:59:59 Lusaka
});

test('arts grant without a project period: 12 months from issue', () => {
  const v = validityFor('arts-grant', {}, issued);
  expect(iso(v.validFrom)).toBe('2026-12-02T08:00:00.000Z');
  expect(iso(v.validTo)).toBe('2027-12-02T08:00:00.000Z');
});

test('a service without a rule is refused', () => {
  expect(() => validityFor('film-screening-licence', {}, issued)).toThrow('No validity rule for service "film-screening-licence"');
});

test('lusakaMoment refuses bad dates instead of guessing', () => {
  expect(lusakaMoment('20/12/2026')).toBeNull();
  expect(lusakaMoment(undefined)).toBeNull();
  expect(iso(lusakaMoment('2026-12-20', 'xx'))).toBe('2026-12-19T22:00:00.000Z'); // a bad time falls back to 00:00
});
