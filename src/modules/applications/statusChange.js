// src/modules/applications/statusChange.js
// Every status change goes through here, so each one has a history row (D7) and fires
// Person 6's status hook (API.md, "Notifications and the status hook").
//
//   applyStatusChange(tx, application, to, actor, opts)  saves the status + history row INSIDE the
//                                                        caller's transaction. Does not fire the hook.
//   notify(application, from, to, actor, comment, extra) fires the hook. Call it AFTER the transaction
//                                                        has committed, never inside it.
//   changeStatus(applicationId, to, actor, comment)      for the system moves the hook makes
//                                                        (APPROVED_FOR_PAYMENT -> PENDING_PAYMENT,
//                                                        APPROVED_FOR_ISSUANCE -> PERMIT_ISSUED): its own
//                                                        transaction, then the hook for the new status.
//   actorFor(auth)                                       { id, name, role } for the hook, from req.auth.
//
// Use applyStatusChange when something else must be saved in the same transaction
// (e.g. mock pay: the payment and PAYMENT_PAID together), then notify() after it.
const prisma = require('../../config/db');
const AppError = require('../../utils/AppError');

const STALE = 'Someone else just updated this application. Reload the page and check it again.';

// D5: the first approval or a rejection is "the decision"; decided_at records when.
const DECIDED = ['APPROVED_FOR_PAYMENT', 'APPROVED_FOR_ISSUANCE', 'REJECTED'];

// The only moves changeStatus() makes. Staff moves are checked by workflow.decide(); mock pay
// checks its own (PENDING_PAYMENT -> PAYMENT_PAID) and calls applyStatusChange directly.
const SYSTEM_MOVES = {
  APPROVED_FOR_PAYMENT: ['PENDING_PAYMENT'],
  APPROVED_FOR_ISSUANCE: ['PERMIT_ISSUED'],
};

// The hook module requires this one (for changeStatus), so load it when first needed, not at the top:
// two modules that require each other at load time see each other half-built.
const hook = () => require('../notifications/onStatusChange');

// application: the row as read in this transaction, at least { id, status }. If it has currentStep,
//              the change also checks the step hasn't moved (two staff acting at once).
// actor:       who made the change; actor.id is written as the history row's actor (required).
// opts:        comment (or null), action (the history action, default = the new status),
//              currentStep (the new step, if it changes).
// Throws 409 if someone else changed the application since it was read.
async function applyStatusChange(tx, application, to, actor, { comment = null, action = to, currentStep } = {}) {
  if (!actor || actor.id == null) {
    throw new Error('applyStatusChange needs actor.id: history rows must name who made the change');
  }

  const where = { id: application.id, status: application.status };
  if (application.currentStep != null) where.currentStep = application.currentStep;

  const { count } = await tx.application.updateMany({
    where,
    data: { status: to, ...(currentStep != null && { currentStep }) },
  });
  if (count === 0) throw new AppError(409, STALE);

  // Only the first decision sets decided_at (D5)
  if (DECIDED.includes(to)) {
    await tx.application.updateMany({ where: { id: application.id, decidedAt: null }, data: { decidedAt: new Date() } });
  }

  await tx.applicationHistory.create({
    data: {
      applicationId: application.id, action,
      fromStatus: application.status, toStatus: to,   // D7: every status change records from and to
      actorId: actor.id, comment,
    },
  });
  return { from: application.status, to };
}

// Fire the hook without waiting. It never throws back, but a bug in it must never break the
// response either, so anything it rejects with is dropped here.
function notify(application, from, to, actor, comment = null, extra) {
  const args = [{ id: application.id }, from, to, actor, comment, ...(extra ? [extra] : [])];
  Promise.resolve()
    .then(() => hook().onStatusChange(...args))
    .catch(() => {});
}

// A system move made by the hook. Its own transaction, then the hook for the new status.
// actor: the hook passes { ...SYSTEM_ACTOR, id: <the id of the person whose change triggered it> },
// because a history row must name a user (application_history.actor_id is NOT NULL).
async function changeStatus(applicationId, to, actor, comment = null) {
  const from = await prisma.$transaction(async (tx) => {
    const app = await tx.application.findUnique({ where: { id: applicationId }, select: { id: true, status: true } });
    if (!app) throw new AppError(404, 'Application not found');
    if (!(SYSTEM_MOVES[app.status] || []).includes(to)) {
      throw new AppError(409, `The system can't move an application from ${app.status} to ${to}`);
    }
    await applyStatusChange(tx, app, to, actor, { comment });
    return app.status;
  });
  notify({ id: applicationId }, from, to, actor, comment);
  return { from, to };
}

// The hook wants the actor's name too; req.auth only has the id and role.
async function actorFor(auth) {
  const user = await prisma.user.findUnique({ where: { id: auth.userId }, select: { id: true, name: true, role: true } });
  return user ? { id: user.id, name: user.name, role: user.role } : { id: auth.userId, name: null, role: auth.role };
}

module.exports = { applyStatusChange, notify, changeStatus, actorFor, DECIDED, SYSTEM_MOVES, STALE };
