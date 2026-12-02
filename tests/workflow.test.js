// Workflow rules (src/modules/applications/workflow.js). No database needed.
const { decide, canAct } = require('../src/modules/applications/workflow');

// Like the event permit: step 1 officer, step 2 admin.
const steps = [
  { stepOrder: 1, name: 'Officer Review', roleRequired: 'OFFICER' },
  { stepOrder: 2, name: 'Permit Approval', roleRequired: 'ADMIN' },
];
const app = (status, currentStep) => ({ status, currentStep });

test('officer approving step 1 moves the application to step 2, UNDER_REVIEW', () => {
  const r = decide({ application: app('SUBMITTED', 1), steps, role: 'OFFICER', action: 'APPROVE' });
  expect(r).toMatchObject({ status: 'UNDER_REVIEW', currentStep: 2, historyAction: 'STEP_APPROVED', comment: null });
});

test('admin approving the last step finishes it: APPROVED_FOR_ISSUANCE', () => {
  const r = decide({ application: app('UNDER_REVIEW', 2), steps, role: 'ADMIN', action: 'APPROVE', comment: ' Looks good ' });
  expect(r).toMatchObject({ status: 'APPROVED_FOR_ISSUANCE', currentStep: 2, historyAction: 'APPROVED_FOR_ISSUANCE', comment: 'Looks good' });
});

test('an officer cannot act on an admin step (403)', () => {
  expect(() => decide({ application: app('UNDER_REVIEW', 2), steps, role: 'OFFICER', action: 'APPROVE' }))
    .toThrow(expect.objectContaining({ status: 403 }));
});

test('an admin can act on an officer step', () => {
  expect(canAct('ADMIN', steps[0])).toBe(true);
  expect(canAct('CITIZEN', steps[0])).toBe(false);
});

test('reject and return need a comment (400)', () => {
  for (const action of ['REJECT', 'RETURN']) {
    expect(() => decide({ application: app('SUBMITTED', 1), steps, role: 'OFFICER', action, comment: '   ' }))
      .toThrow(expect.objectContaining({ status: 400 }));
  }
  const r = decide({ application: app('SUBMITTED', 1), steps, role: 'OFFICER', action: 'RETURN', comment: 'Add the venue letter' });
  expect(r).toMatchObject({ status: 'REVERTED', currentStep: 1, historyAction: 'REVERTED' });
});

test('finished applications cannot be changed (409)', () => {
  for (const status of ['APPROVED_FOR_ISSUANCE', 'REJECTED', 'REVERTED', 'DRAFT', 'PERMIT_ISSUED']) {
    expect(() => decide({ application: app(status, 1), steps, role: 'ADMIN', action: 'APPROVE' }))
      .toThrow(expect.objectContaining({ status: 409 }));
  }
});

test('an unknown action is a 400', () => {
  expect(() => decide({ application: app('SUBMITTED', 1), steps, role: 'ADMIN', action: 'DELETE' }))
    .toThrow(expect.objectContaining({ status: 400 }));
});

// A3: with a fee the last approval goes to payment; without one (the grant) straight to issuance.
test('last approval with a fee goes to APPROVED_FOR_PAYMENT', () => {
  const paid = { ...app('UNDER_REVIEW', 2), feeAmount: '500' };
  const r = decide({ application: paid, steps, role: 'ADMIN', action: 'APPROVE' });
  expect(r).toMatchObject({ status: 'APPROVED_FOR_PAYMENT', currentStep: 2, historyAction: 'APPROVED_FOR_PAYMENT' });
});

test('last approval with no fee goes straight to APPROVED_FOR_ISSUANCE', () => {
  for (const feeAmount of [0, '0', '0.00', null, undefined]) {
    const r = decide({ application: { ...app('UNDER_REVIEW', 2), feeAmount }, steps, role: 'ADMIN', action: 'APPROVE' });
    expect(r.status).toBe('APPROVED_FOR_ISSUANCE');
  }
});

test('after payment: approve for issuance only once the payment is verified', () => {
  const paid = { ...app('PAYMENT_PAID', 2), feeAmount: '500' };
  expect(() => decide({ application: paid, steps, role: 'ADMIN', action: 'APPROVE' }))
    .toThrow(expect.objectContaining({ status: 409, message: 'Verify the payment first' }));
  const r = decide({ application: paid, steps, role: 'ADMIN', action: 'APPROVE', paymentVerified: true });
  expect(r).toMatchObject({ status: 'APPROVED_FOR_ISSUANCE', currentStep: 2, historyAction: 'APPROVED_FOR_ISSUANCE' });
});

test('after payment: reject is allowed (with a comment), return is not', () => {
  const paid = { ...app('PAYMENT_PAID', 2), feeAmount: '500' };
  expect(decide({ application: paid, steps, role: 'ADMIN', action: 'REJECT', comment: 'Venue withdrawn' }))
    .toMatchObject({ status: 'REJECTED', historyAction: 'REJECTED' });
  expect(() => decide({ application: paid, steps, role: 'ADMIN', action: 'RETURN', comment: 'Fix it' }))
    .toThrow(expect.objectContaining({ status: 409 }));
});

test('after payment: an officer cannot approve the admin step', () => {
  const paid = { ...app('PAYMENT_PAID', 2), feeAmount: '500' };
  expect(() => decide({ application: paid, steps, role: 'OFFICER', action: 'APPROVE', paymentVerified: true }))
    .toThrow(expect.objectContaining({ status: 403 }));
});

test('the system steps cannot be acted on by staff (409)', () => {
  for (const status of ['APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT']) {
    expect(() => decide({ application: app(status, 2), steps, role: 'ADMIN', action: 'APPROVE' }))
      .toThrow(expect.objectContaining({ status: 409 }));
  }
});
