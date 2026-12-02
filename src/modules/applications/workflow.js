// src/modules/applications/workflow.js
// The approval rules for officers and admins. Pure logic: no database, no req/res,
// so the rules are easy to read and to test (see tests/workflow.test.js).
//
// How an application moves (D8, A3):
//   SUBMITTED --APPROVE step 1--> UNDER_REVIEW (step 2) --APPROVE last step--> APPROVED_FOR_PAYMENT   (fee > 0)
//                                                                         \--> APPROVED_FOR_ISSUANCE  (no fee: the grant)
//   APPROVED_FOR_PAYMENT --(hook: invoice)--> PENDING_PAYMENT --(mock pay)--> PAYMENT_PAID
//   PAYMENT_PAID --APPROVE, once the payment is verified--> APPROVED_FOR_ISSUANCE --(hook)--> PERMIT_ISSUED
//   SUBMITTED / UNDER_REVIEW / PAYMENT_PAID --REJECT--> REJECTED   (comment required; after payment the hook refunds)
//   SUBMITTED / UNDER_REVIEW --RETURN--> REVERTED   (comment required: tell the citizen what to fix)
// The moves marked (hook) and (mock pay) are made by the system, not by this function.
const AppError = require('../../utils/AppError');

const ACTIONS = ['APPROVE', 'REJECT', 'RETURN'];
const OPEN_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'PAYMENT_PAID'];   // the only statuses staff can act on
const MAX_COMMENT = 1000;

// Which workflow step is the application on right now? null if the steps are missing.
function currentStepOf(application, steps) {
  return steps.find((s) => s.stepOrder === application.currentStep) ?? null;
}

// Can this role act on that step? ADMIN can act on any step; OFFICER only on OFFICER steps.
function canAct(role, step) {
  if (!step) return false;
  return role === 'ADMIN' || step.roleRequired === role;
}

// Work out what an action does. Throws an AppError if it isn't allowed.
// paymentVerified: has an officer verified the paid payment (payments.verified_at)? Only read at PAYMENT_PAID.
// Returns { status, currentStep, historyAction, comment, stepName }.
function decide({ application, steps, role, action, comment, paymentVerified = false }) {
  if (!ACTIONS.includes(action)) {
    throw new AppError(400, 'action must be APPROVE, REJECT or RETURN');
  }
  if (!OPEN_STATUSES.includes(application.status)) {
    throw new AppError(409, `This application is ${application.status} and can no longer be changed`);
  }

  const step = currentStepOf(application, steps);
  if (!step) {
    throw new AppError(409, 'This application is on a workflow step that no longer exists. Ask an admin to check the service.');
  }
  if (!canAct(role, step)) {
    throw new AppError(403, `Only ${step.roleRequired === 'ADMIN' ? 'an admin' : 'an officer'} can act on "${step.name}"`);
  }

  const text = typeof comment === 'string' ? comment.trim() : '';
  if (text.length > MAX_COMMENT) {
    throw new AppError(400, `Keep the comment to ${MAX_COMMENT} characters or fewer`);
  }
  if (action !== 'APPROVE' && !text) {
    throw new AppError(400, 'A comment is required when you reject or return an application');
  }

  const base = { comment: text || null, stepName: step.name };
  const stay = application.currentStep;

  // After payment: approve for issuance (once verified) or reject (the hook refunds). No return.
  if (application.status === 'PAYMENT_PAID') {
    if (action === 'RETURN') throw new AppError(409, 'A paid application can only be approved for issuance or rejected');
    if (action === 'REJECT') return { ...base, status: 'REJECTED', currentStep: stay, historyAction: 'REJECTED' };
    if (!paymentVerified) throw new AppError(409, 'Verify the payment first');
    return { ...base, status: 'APPROVED_FOR_ISSUANCE', currentStep: stay, historyAction: 'APPROVED_FOR_ISSUANCE' };
  }

  if (action === 'REJECT') return { ...base, status: 'REJECTED', currentStep: stay, historyAction: 'REJECTED' };
  if (action === 'RETURN') return { ...base, status: 'REVERTED', currentStep: stay, historyAction: 'REVERTED' };

  // APPROVE: move to the next step, or finish if this was the last one.
  const next = steps
    .filter((s) => s.stepOrder > application.currentStep)
    .sort((a, b) => a.stepOrder - b.stepOrder)[0];

  if (next) return { ...base, status: 'UNDER_REVIEW', currentStep: next.stepOrder, historyAction: 'STEP_APPROVED' };

  // Last step. A3: a service with a fee goes to payment first; one without (the grant) straight to issuance.
  const to = Number(application.feeAmount) > 0 ? 'APPROVED_FOR_PAYMENT' : 'APPROVED_FOR_ISSUANCE';
  return { ...base, status: to, currentStep: stay, historyAction: to };
}

module.exports = { ACTIONS, OPEN_STATUSES, currentStepOf, canAct, decide };
