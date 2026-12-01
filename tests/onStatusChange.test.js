// The status hook (src/modules/notifications/onStatusChange.js). For now a no-op that Person 3 can call.
const { onStatusChange, SYSTEM_ACTOR } = require('../src/modules/notifications/onStatusChange');

const application = { id: 12, referenceNo: 'MCA-2026-00012', status: 'APPROVED_FOR_PAYMENT' };
const officer = { id: 3, name: 'Test Officer', role: 'OFFICER' };

test('can be called the way Person 3 calls it, and resolves without doing anything', async () => {
  await expect(onStatusChange(application, 'UNDER_REVIEW', 'APPROVED_FOR_PAYMENT', officer, null)).resolves.toBeUndefined();
});

test('accepts the optional extra argument (e.g. the declaration at submit)', async () => {
  const extra = { declaration: { typedName: 'Test Citizen', agreed: true } };
  await expect(onStatusChange(application, 'DRAFT', 'SUBMITTED', officer, null, extra)).resolves.toBeUndefined();
});

test('returns a promise, so the caller can add .catch() and not wait for it', () => {
  const result = onStatusChange(application, 'UNDER_REVIEW', 'REVERTED', officer, 'Please add the venue letter');
  expect(typeof result.then).toBe('function');
  expect(typeof result.catch).toBe('function');
});

test('the system actor is fixed and cannot be changed by accident', () => {
  expect(SYSTEM_ACTOR).toEqual({ id: null, name: 'System', role: 'SYSTEM' });
  expect(Object.isFrozen(SYSTEM_ACTOR)).toBe(true);
});
