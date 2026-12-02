// Who may download a document (src/modules/documents/downloadAccess.js), decision A5. No database needed.
const downloadAccess = require('../src/modules/documents/downloadAccess');

const citizen = { userId: 1, role: 'CITIZEN' };
const otherCitizen = { userId: 2, role: 'CITIZEN' };
const assignedOfficer = { userId: 3, role: 'OFFICER' };
const otherOfficer = { userId: 4, role: 'OFFICER' };
const admin = { userId: 5, role: 'ADMIN' };

const attached = { userId: 1, application: { assignedOfficerId: 3 } }; // citizen 1's file, officer 3's case
const unattached = { userId: 1, application: null }; // uploaded, not yet submitted
const unassigned = { userId: 1, application: { assignedOfficerId: null } };

test('the owner can download their own file, attached or not', () => {
  expect(downloadAccess(attached, citizen)).toBe('allow');
  expect(downloadAccess(unattached, citizen)).toBe('allow');
});

test("another citizen gets 404 (looks like it doesn't exist)", () => {
  expect(downloadAccess(attached, otherCitizen)).toBe(404);
  expect(downloadAccess(unattached, otherCitizen)).toBe(404);
});

test('the assigned case officer can download files of their case', () => {
  expect(downloadAccess(attached, assignedOfficer)).toBe('allow');
});

test('any other officer gets 403', () => {
  expect(downloadAccess(attached, otherOfficer)).toBe(403);
});

test('an officer cannot open a file that is not on an assigned case', () => {
  expect(downloadAccess(unattached, assignedOfficer)).toBe(403);
  expect(downloadAccess(unassigned, assignedOfficer)).toBe(403);
});

test('admins can download any file', () => {
  expect(downloadAccess(attached, admin)).toBe('allow');
  expect(downloadAccess(unattached, admin)).toBe('allow');
});

test('no document, or no login, is a 404', () => {
  expect(downloadAccess(null, citizen)).toBe(404);
  expect(downloadAccess(attached, null)).toBe(404);
});
