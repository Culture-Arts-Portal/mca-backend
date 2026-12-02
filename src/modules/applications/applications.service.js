// src/modules/applications/applications.service.js
// The rules for applications. No req/res here: only data and decisions.
const prisma = require('../../config/db');
const AppError = require('../../utils/AppError');
const nextReference = require('../../utils/reference');
const validateFormData = require('./validateFormData');
const attachFiles = require('./attachFiles');

// Work out the fee in kwacha.
// A service with feeRules (the event permit) charges by an answer; feeRules amounts are in ngwee.
function feeFor(service, answers) {
  const rules = service.formSchema.feeRules;
  if (!rules) return Number(service.fee);
  const amount = rules.amounts?.[answers[rules.field]];
  if (amount === undefined || amount === null) return Number(service.fee);
  return rules.unit === 'ngwee' ? amount / 100 : amount;
}

exports.create = async ({ userId, serviceSlug, formData }) => {
  // 1. The service must exist and be published
  if (!serviceSlug) throw new AppError(400, 'serviceSlug is required');
  const service = await prisma.service.findUnique({ where: { slug: serviceSlug } });
  if (!service || !service.isPublished) throw new AppError(404, 'Service not found');

  // 2. Check the answers against the service's form
  const schema = service.formSchema;
  const { errors, clean } = validateFormData(schema, formData);
  if (errors.length > 0) throw new AppError(400, errors[0]);

  // 3. "requires": e.g. a grant needs an approved artist registration first
  if (schema.requires) {
    const held = await prisma.application.findFirst({
            where: {
        userId,
        status: { in: [schema.requires.status, 'PERMIT_ISSUED'] },   // D9: approved for issuance, or already issued
        service: { slug: schema.requires.service },
      },
    });
    if (!held) throw new AppError(403, schema.requires.message);
  }

  // 4. Save the application and its first history row. No payment yet: Person 6's hook creates it
  //    with an invoice at APPROVED_FOR_PAYMENT (A3); fee_amount is the amount it will copy.
  //    One transaction: the reference number and all rows are saved, or none
  //    (if saving fails, the reference number is given back to the counter).
  //    D2-D5: the reference, fee, form version and submit time are fixed now.
  const fee = feeFor(service, clean);
  const application = await prisma.$transaction(async (tx) => {
    const referenceNo = await nextReference(tx);
    const created = await tx.application.create({
      data: {
        referenceNo,
        userId,
        serviceId: service.id,
        formData: clean,
        formVersion: schema.version,
        feeAmount: fee,
        submittedAt: new Date(),
        status: 'SUBMITTED',
        currentStep: 1,
        history: { create: { action: 'SUBMITTED', toStatus: 'SUBMITTED', actorId: userId } },   // D7
      },
    });

    // 5. Attach the uploaded files to this application (D10), so case officers can see them.
    await attachFiles(tx, { userId, applicationId: created.id, schema, answers: clean });

    // 6. D6 (changed 2 Dec): no automatic assignment. The case waits as SUBMITTED, unassigned,
    //    until an administrator assigns it to a case officer (PATCH /applications/:id/assign).
    return created;
  });

  return {
    id: application.id,
    referenceNo: application.referenceNo,
    status: application.status,
    currentStep: application.currentStep,
    fee: String(fee),
    submittedAt: application.submittedAt,
  };
};

// GET /api/applications/mine: this citizen's applications, newest first
exports.listMine = (userId) =>
  prisma.application.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      referenceNo: true,
      status: true,
      currentStep: true,
      createdAt: true,
      service: { select: { name: true, slug: true } },
    },
  });

// ======================================================================
// Back office (Person 5): the officer queue, one application, decisions.
// ======================================================================
const workflow = require('./workflow');

const STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'REVERTED', 'APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT', 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', 'PERMIT_ISSUED', 'REJECTED'];
const STAFF = ['OFFICER', 'ADMIN'];

// "SUBMITTED,UNDER_REVIEW" -> ['SUBMITTED', 'UNDER_REVIEW']. Empty -> the open statuses.
function parseStatuses(raw) {
  if (!raw) return workflow.OPEN_STATUSES;
  const list = String(raw).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const bad = list.find((s) => !STATUSES.includes(s));
  if (bad) throw new AppError(400, `Unknown status "${bad}"`);
  return list;
}

// Ids in URLs arrive as text. Anything that isn't a whole number can't be an application.
function parseId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new AppError(404, 'Application not found');
  return id;
}

// The step the application is on, in the shape the frontend uses.
// Every staff member SEES every case, but a case officer can only ACT on cases an administrator
// assigned to them (D6, changed 2 Dec). Administrators can act on every case.
const assignedToMe = (application, auth) => auth.role === 'ADMIN' || application.assignedOfficerId === auth.userId;

function stepInfo(application, steps, auth) {
  const step = workflow.currentStepOf(application, steps);
  const open = workflow.OPEN_STATUSES.includes(application.status);
  return {
    step: step ? { order: step.stepOrder, name: step.name, roleRequired: step.roleRequired, total: steps.length } : null,
    canAct: open && workflow.canAct(auth.role, step) && assignedToMe(application, auth),
  };
}

// GET /api/applications/queue?status=SUBMITTED,UNDER_REVIEW&service=event-permit
// Oldest first, so applicants are served in the order they applied.
exports.queue = async ({ auth, status, service }) => {
  const statuses = parseStatuses(status);
  const rows = await prisma.application.findMany({
    where: {
      status: { in: statuses },
      ...(service && { service: { slug: String(service) } }),
    },
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: {
      id: true, referenceNo: true, status: true, currentStep: true, createdAt: true, updatedAt: true,
      assignedOfficerId: true,
      user: { select: { name: true } },
      assignedOfficer: { select: { id: true, name: true } },
      service: { select: { name: true, slug: true, workflowSteps: { orderBy: { stepOrder: 'asc' } } } },
    },
  });

  return rows.map(({ user, service: svc, ...app }) => ({
    ...app,
    applicant: { name: user.name },
    service: { name: svc.name, slug: svc.slug },
    ...stepInfo(app, svc.workflowSteps, auth),
  }));
};

// Everything about one application. Used by the officer's detail page.
const DETAIL_INCLUDE = {
  user: { select: { id: true, name: true, email: true, phone: true } },   // never passwordHash, never NRC
  assignedOfficer: { select: { id: true, name: true } },
  service: { select: { id: true, name: true, slug: true, formSchema: true, workflowSteps: { orderBy: { stepOrder: 'asc' } } } },
  history: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { actor: { select: { name: true, role: true } } } },
  documents: { select: { id: true, kind: true, fieldName: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true } },
  payments: {
    select: {
      id: true, amount: true, status: true, method: true, invoiceNo: true, receiptNo: true,
      paidAt: true, verifiedAt: true, refundedAt: true,
    },
  },
};

function toDetail(app, auth) {
  const { user, service, history, ...rest } = app;
  const { workflowSteps, ...svc } = service;
  return {
    ...rest,
    service: svc,
    workflowSteps,
    applicant: user,
    history: history.map((h) => ({
      id: h.id, action: h.action, fromStatus: h.fromStatus, toStatus: h.toStatus, comment: h.comment, createdAt: h.createdAt,
      actor: { name: h.actor.name, role: h.actor.role },
    })),
    ...stepInfo(app, workflowSteps, auth),
  };
}

// Citizens may only see their own. Anyone else gets the same 404 as a missing one,
// so nobody can find out which reference numbers exist (see API.md).
function assertCanSee(app, auth) {
  if (!app) throw new AppError(404, 'Application not found');
  if (!STAFF.includes(auth.role) && app.userId !== auth.userId) throw new AppError(404, 'Application not found');
}

// GET /api/applications/:referenceNo
exports.getByReference = async (referenceNo, auth) => {
  const app = await prisma.application.findUnique({ where: { referenceNo: String(referenceNo) }, include: DETAIL_INCLUDE });
  assertCanSee(app, auth);
  return toDetail(app, auth);
};

// GET /api/applications/:id/history
exports.history = async (rawId, auth) => {
  const app = await prisma.application.findUnique({
    where: { id: parseId(rawId) },
    select: { userId: true, assignedOfficerId: true, history: DETAIL_INCLUDE.history },
  });
  assertCanSee(app, auth);
  return app.history.map((h) => ({
    id: h.id, action: h.action, fromStatus: h.fromStatus, toStatus: h.toStatus, comment: h.comment, createdAt: h.createdAt,
    actor: { name: h.actor.name, role: h.actor.role },
  }));
};

// D5: the first approval or a rejection is "the decision"; decided_at records when.
const DECIDED = ['APPROVED_FOR_PAYMENT', 'APPROVED_FOR_ISSUANCE', 'REJECTED'];

// PATCH /api/applications/:id/status   body: { action: 'APPROVE' | 'REJECT' | 'RETURN', comment }
exports.updateStatus = async (rawId, { action, comment } = {}, auth) => {
  const id = parseId(rawId);
  const app = await prisma.application.findUnique({
    where: { id },
    include: { service: { select: { workflowSteps: { orderBy: { stepOrder: 'asc' } } } } },
  });
  if (!app) throw new AppError(404, 'Application not found');

  // Case officers can look at every case but only act on their own (D6, changed 2 Dec).
  if (auth.role === 'OFFICER' && app.assignedOfficerId !== auth.userId) {
    throw new AppError(403, app.assignedOfficerId
      ? 'This case is assigned to another case officer. Only they can act on it.'
      : 'This case isn\u2019t assigned yet. An administrator assigns it to a case officer first.');
  }

  // The rules live in workflow.js. It throws 400/403/409 if the action isn't allowed.
  const result = workflow.decide({
    application: app,
    steps: app.service.workflowSteps,
    role: auth.role,
    action: typeof action === 'string' ? action.toUpperCase() : action,
    comment,
    fee: app.feeAmount,   // D3: fixed at submit. A fee means payment comes next (D8)
  });

  // Save the new status and the history row together: both, or neither.
  // The "where" also checks nobody changed it since we read it (two officers clicking at once).
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.application.updateMany({
      where: { id, status: app.status, currentStep: app.currentStep },
      data: {
        status: result.status,
        currentStep: result.currentStep,
        ...(DECIDED.includes(result.status) && !app.decidedAt && { decidedAt: new Date() }),
      },
    });
    if (count === 0) throw new AppError(409, 'Someone else just updated this application. Reload the page and check it again.');

    await tx.applicationHistory.create({
      data: {
        applicationId: id, action: result.historyAction,
        fromStatus: app.status, toStatus: result.status,   // D7: every status change records from and to
        actorId: auth.userId, comment: result.comment,
      },
    });
  });

  const fresh = await prisma.application.findUnique({ where: { id }, include: DETAIL_INCLUDE });
  return toDetail(fresh, auth);
};

// PATCH /api/applications/:id/assign   body: { officerId }   (administrators only)
// D6 (changed 2 Dec): an administrator chooses the case officer. Assigning a new case moves it
// from SUBMITTED to UNDER_REVIEW; reassigning an open case keeps its status. Both write history.
exports.assign = async (rawId, officerId, auth) => {
  const id = parseId(rawId);
  const app = await prisma.application.findUnique({ where: { id }, include: { assignedOfficer: { select: { name: true } } } });
  if (!app) throw new AppError(404, 'Application not found');
  if (!workflow.OPEN_STATUSES.includes(app.status)) {
    throw new AppError(409, `Only open cases can be assigned. This one is ${app.status}.`);
  }

  const officer = Number.isInteger(officerId)
    ? await prisma.user.findFirst({ where: { id: officerId, deletedAt: null }, select: { id: true, name: true, role: true, suspendedAt: true } })
    : null;
  if (!officer || officer.role !== 'OFFICER' || officer.suspendedAt) {
    throw new AppError(400, 'Choose an active case officer');
  }

  if (app.assignedOfficerId !== officer.id) {
    const toStatus = app.status === 'SUBMITTED' ? 'UNDER_REVIEW' : app.status;
    const reassigning = app.assignedOfficerId !== null;
    await prisma.$transaction(async (tx) => {
      // Same safety check as decisions: nobody changed it since we read it.
      const { count } = await tx.application.updateMany({
        where: { id, status: app.status, assignedOfficerId: app.assignedOfficerId },
        data: { assignedOfficerId: officer.id, status: toStatus },
      });
      if (count === 0) throw new AppError(409, 'Someone else just updated this application. Reload the page and check it again.');
      await tx.applicationHistory.create({
        data: {
          applicationId: id, action: reassigning ? 'REASSIGNED' : 'ASSIGNED',
          fromStatus: app.status, toStatus, actorId: auth.userId,
          comment: reassigning ? `Reassigned from ${app.assignedOfficer?.name ?? 'another officer'} to ${officer.name}` : `Assigned to ${officer.name}`,
        },
      });
    });
  }

  const fresh = await prisma.application.findUnique({ where: { id }, include: DETAIL_INCLUDE });
  return toDetail(fresh, auth);
};
