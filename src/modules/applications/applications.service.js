// src/modules/applications/applications.service.js
// The rules for applications. No req/res here: only data and decisions.
const prisma = require('../../config/db');
const AppError = require('../../utils/AppError');
const nextReference = require('../../utils/reference');
const validateFormData = require('./validateFormData');
const { applyStatusChange, notify, actorFor } = require('./statusChange');
const { SYSTEM_ACTOR } = require('../notifications/onStatusChange');
const { approvedRegistration } = require('../documents/grantReuse');


// Work out the fee in kwacha.
// A service with feeRules (the event permit) charges by an answer; feeRules amounts are in ngwee.
function feeFor(service, answers) {
  const rules = service.formSchema.feeRules;
  if (!rules) return Number(service.fee);
  const amount = rules.amounts?.[answers[rules.field]];
  if (amount === undefined || amount === null) return Number(service.fee);
  return rules.unit === 'ngwee' ? amount / 100 : amount;
}

// The file answers in clean formData: [{ field, ids }]. Hidden fields (showIf) are already gone.
function fileAnswers(schema, clean) {
  return (schema.steps || [])
    .flatMap((step) => step.fields)
    .filter((f) => f.type === 'file' && Array.isArray(clean[f.name]))
    .map((f) => ({ field: f, ids: clean[f.name] }));
}

// API.md "How a file gets onto an application": each id must be this citizen's own upload, for this
// field, not yet part of an application. A missing file and someone else's file get the same answer,
// so ids can't be probed. Grant reuse (requires.reuseDocuments) needs nothing here: those files keep
// their link to the artist registration.
// ownApplicationId (resubmit only): files already on that application may be sent again, to keep them.
async function checkFiles(userId, files, ownApplicationId = null) {
  const ids = files.flatMap((f) => f.ids);
  if (ids.length === 0) return;
  const docs = await prisma.document.findMany({
    where: { id: { in: ids } },
    select: { id: true, userId: true, kind: true, fieldName: true, applicationId: true },
  });
  const byId = new Map(docs.map((d) => [d.id, d]));
  for (const { field, ids: fieldIds } of files) {
    for (const id of fieldIds) {
      const doc = byId.get(id);
      if (!doc || doc.userId !== userId || doc.kind !== 'UPLOAD') {
        throw new AppError(400, `${field.label}: a file wasn't found. Upload it again.`);
      }
      if (doc.fieldName !== field.name) throw new AppError(400, `${field.label}: a file was uploaded for a different question`);
      if (doc.applicationId !== null && doc.applicationId !== ownApplicationId) {
        throw new AppError(409, `${field.label}: a file is already part of another application. Upload it again.`);
      }
    }
  }
}

// Link the checked files to the new application, inside its transaction. Only files still unattached
// move, so two submits racing for the same upload can't both get it.
async function attachFiles(tx, userId, applicationId, files) {
  const ids = files.flatMap((f) => f.ids);
  if (ids.length === 0) return;
  const { count } = await tx.document.updateMany({
    where: { id: { in: ids }, userId, applicationId: null },
    data: { applicationId },
  });
  if (count !== ids.length) {
    throw new AppError(409, 'One of your files was just removed or used in another application. Reload the page and try again.');
  }
}

// The applicant's declaration (API.md "Applicant's signature on the GS1"): sent outside formData as
// { typedName, agreed: true }. It must be ticked, and the typed name must be the account's name,
// ignoring capitals and spaces. Only asked for when the service's form has a declaration.
// Returns what the hook needs to sign the GS1, or null when the form has no declaration.
const DECLARATION_MESSAGE = 'Tick the declaration and type your name to submit';
const squash = (name) => String(name || '').replace(/\s+/g, '').toLowerCase();

function checkDeclaration(schema, declaration, accountName) {
  if (!schema.declaration) return null;
  const typedName = typeof declaration?.typedName === 'string' ? declaration.typedName.trim().replace(/\s+/g, ' ') : '';
  if (declaration?.agreed !== true || !typedName || typedName.length > 100 || squash(typedName) !== squash(accountName)) {
    throw new AppError(400, DECLARATION_MESSAGE);
  }
  return { typedName, agreed: true };
}

// "requires": e.g. a grant needs an approved artist registration first. Used at submit and resubmit.
// D9 (amended 2 Dec): the registration must be APPROVED_FOR_ISSUANCE, or PERMIT_ISSUED with a certificate
// that is VALID (not revoked) and not past valid_to. The same rule as grantReuse.js, so the grant's files
// and its eligibility never disagree. 409 otherwise: the citizen's own state is the problem, not their rights.
const LAPSED_MESSAGE = 'Your registration certificate has expired or been revoked. Renew your registration before applying.';

async function checkRequires(schema, userId, now = new Date()) {
  const requires = schema.requires;
  if (!requires) return;
  const service = { slug: requires.service };
  const held = await prisma.application.findFirst({
    where: { userId, service, ...approvedRegistration(requires, now) },
    select: { id: true },
  });
  if (held) return;

  // Issued once, but its certificate has run out or was revoked: say that, not "register first"
  const lapsed = await prisma.application.findFirst({ where: { userId, service, status: 'PERMIT_ISSUED' }, select: { id: true } });
  throw new AppError(409, lapsed ? LAPSED_MESSAGE : requires.message);
}

exports.create = async ({ userId, serviceSlug, formData, declaration }) => {
  // 1. The service must exist and be published
  if (!serviceSlug) throw new AppError(400, 'serviceSlug is required');
  const service = await prisma.service.findUnique({ where: { slug: serviceSlug } });
  if (!service || !service.isPublished) throw new AppError(404, 'Service not found');

  // 2. Check the answers against the service's form
  const schema = service.formSchema;
  const { errors, clean } = validateFormData(schema, formData);
  if (errors.length > 0) throw new AppError(400, errors[0]);

  // 2b. The declaration, signed with the applicant's own name
  const citizen = await actorFor({ userId, role: 'CITIZEN' });
  const signed = checkDeclaration(schema, declaration, citizen.name);

  // 3. "requires": e.g. a grant needs an approved artist registration first
  await checkRequires(schema, userId);

  // 3b. The uploaded files: this citizen's, for these questions, not used yet
  const files = fileAnswers(schema, clean);
  await checkFiles(userId, files);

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
    await attachFiles(tx, userId, created.id, files);   // D10: the uploads now belong to this application

    // 5. D6 (changed 2 Dec): no automatic assignment. The case waits as SUBMITTED, unassigned,
    //    until an administrator assigns it to a case officer (PATCH /applications/:id/assign).
    return created;
  });

  // 6. After the save, without waiting: Person 6's hook (emails, GS1/GS2). The submit was by the
  //    citizen, who signs the GS1 with the declaration. No assignment here: an administrator
  //    assigns the case later (D6, changed 2 Dec).
  notify(application, null, 'SUBMITTED', citizen, null, signed ? { declaration: signed } : undefined);

  return {
    id: application.id,
    referenceNo: application.referenceNo,
    status: application.status,
    currentStep: application.currentStep,
    fee: String(fee),
    submittedAt: application.submittedAt,
  };
};

// PUT /api/applications/:referenceNo/resubmit   (the citizen who owns it, only while REVERTED)
// API.md "Resubmitting a returned application". The citizen sends the whole form again, with the
// declaration, as at submit. File fields replace per field: each list is the field's complete new set,
// so ids already on this application are kept, new uploads are attached, and files left out are
// unlinked (never-attached uploads are cleaned up after 7 days). The fee is worked out again.
// The application goes back to SUBMITTED at step 1 (every approval step runs again on the changed
// answers), then straight back to its case officer if it has one and that account is still active (UNDER_REVIEW);
// otherwise it waits for an administrator to assign it.
const RESUBMIT_ASSIGNED_COMMENT = 'Back to the case officer after the applicant\'s changes';

exports.resubmit = async ({ userId, referenceNo, formData, declaration }) => {
  // 1. Only the owner, and only while it's waiting for their changes. Someone else's looks missing.
  const app = await prisma.application.findUnique({
    where: { referenceNo: String(referenceNo) },
    include: { service: true },
  });
  if (!app || app.userId !== userId) throw new AppError(404, 'Application not found');
  if (app.status !== 'REVERTED') {
    throw new AppError(409, `Only an application returned for changes can be resubmitted. This one is ${app.status}.`);
  }

  // 2. The same checks as a new submit. Until form_versions exists (migration 10), the answers are
  //    checked against the service's current form; the application keeps its form_version.
  const schema = app.service.formSchema;
  const { errors, clean } = validateFormData(schema, formData);
  if (errors.length > 0) throw new AppError(400, errors[0]);
  const citizen = await actorFor({ userId, role: 'CITIZEN' });
  const signed = checkDeclaration(schema, declaration, citizen.name);
  await checkRequires(schema, userId);
  const files = fileAnswers(schema, clean);
  await checkFiles(userId, files, app.id);

  const fee = feeFor(app.service, clean);
  const keep = files.flatMap((f) => f.ids);

  // 3. One transaction: the files, the new answers and fee, the status, and the history rows.
  const saved = await prisma.$transaction(async (tx) => {
    // REVERTED -> SUBMITTED at step 1 (refused with 409 if someone else changed it meanwhile)
    await applyStatusChange(tx, app, 'SUBMITTED', citizen, { action: 'RESUBMITTED', currentStep: 1 });
    await tx.application.update({ where: { id: app.id }, data: { formData: clean, feeAmount: fee } });

    // Files: unlink this application's uploads that aren't in the new set, then link the new ones
    await tx.document.updateMany({
      where: { applicationId: app.id, kind: 'UPLOAD', id: { notIn: keep } },
      data: { applicationId: null },
    });
    const fresh = keep.length
      ? await tx.document.findMany({ where: { id: { in: keep }, applicationId: null }, select: { id: true } })
      : [];
    await attachFiles(tx, userId, app.id, [{ ids: fresh.map((d) => d.id) }]);

    // Back to the case officer who returned it, if that account is still active. Otherwise it waits,
    // unassigned, for an administrator to assign it (D6, changed 2 Dec).
    const submitted = { id: app.id, status: 'SUBMITTED', currentStep: 1 };
    const officer = app.assignedOfficerId
      ? await tx.user.findFirst({ where: { id: app.assignedOfficerId, deletedAt: null, suspendedAt: null, role: 'OFFICER' }, select: { id: true } })
      : null;
    if (!officer) {
      if (app.assignedOfficerId) await tx.application.update({ where: { id: app.id }, data: { assignedOfficerId: null } });
      return submitted;
    }
    const comment = RESUBMIT_ASSIGNED_COMMENT;
    await applyStatusChange(tx, submitted, 'UNDER_REVIEW', { id: officer.id }, { action: 'ASSIGNED', comment });
    return { ...submitted, status: 'UNDER_REVIEW', comment };
  });

  // 4. After the save, without waiting: the hook (a new signed GS1 and the GS2 "Submission received")
  notify(app, 'REVERTED', 'SUBMITTED', citizen, null, signed ? { declaration: signed } : undefined);
  if (saved.status === 'UNDER_REVIEW') notify(app, 'SUBMITTED', 'UNDER_REVIEW', SYSTEM_ACTOR, saved.comment);

  return {
    id: app.id,
    referenceNo: app.referenceNo,
    status: saved.status,
    currentStep: 1,
    fee: String(fee),
    submittedAt: app.submittedAt,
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
    select: { userId: true, history: DETAIL_INCLUDE.history },
  });
  assertCanSee(app, auth);
  return app.history.map((h) => ({
    id: h.id, action: h.action, fromStatus: h.fromStatus, toStatus: h.toStatus, comment: h.comment, createdAt: h.createdAt,
    actor: { name: h.actor.name, role: h.actor.role },
  }));
};

// PATCH /api/applications/:id/status   body: { action: 'APPROVE' | 'REJECT' | 'RETURN', comment }
exports.updateStatus = async (rawId, { action, comment } = {}, auth) => {
  const id = parseId(rawId);
  const app = await prisma.application.findUnique({
    where: { id },
    include: {
      service: { select: { workflowSteps: { orderBy: { stepOrder: 'asc' } } } },
      payments: { where: { status: 'PAID' }, select: { verifiedAt: true } },
    },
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
    paymentVerified: app.payments.some((p) => p.verifiedAt),   // D12: issuance waits for the officer's check
  });

  // Save the new status and the history row together: both, or neither.
  // applyStatusChange also checks nobody changed it since we read it (two officers clicking at once).
  const actor = await actorFor(auth);
  await prisma.$transaction((tx) => applyStatusChange(tx, app, result.status, actor, {
    comment: result.comment, action: result.historyAction, currentStep: result.currentStep,
  }));

  // After the save, without waiting: Person 6's hook (emails, invoice, PDFs).
  notify(app, app.status, result.status, actor, result.comment);

  const fresh = await prisma.application.findUnique({ where: { id }, include: DETAIL_INCLUDE });
  return toDetail(fresh, auth);
};

// PATCH /api/applications/:id/assign   body: { officerId }   (administrators only)
// D6 (changed 2 Dec): an administrator chooses the case officer. Assigning a new case moves it
// SUBMITTED -> UNDER_REVIEW; reassigning an open case keeps its status. Both write history (D7),
// through applyStatusChange like every other change, and a status change fires the hook.
exports.assign = async (rawId, officerId, auth) => {
  const id = parseId(rawId);
  // The officer first: a deleted or suspended account can never be given a case.
  const officer = Number.isInteger(officerId)
    ? await prisma.user.findFirst({ where: { id: officerId, deletedAt: null }, select: { id: true, name: true, role: true, suspendedAt: true } })
    : null;
  if (!officer || officer.role !== 'OFFICER' || officer.suspendedAt) {
    throw new AppError(400, 'Choose an active case officer');
  }

  const app = await prisma.application.findUnique({ where: { id }, include: { assignedOfficer: { select: { name: true } } } });
  if (!app) throw new AppError(404, 'Application not found');
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(app.status)) {
    throw new AppError(409, `Only open cases can be assigned. This one is ${app.status}.`);
  }

  if (app.assignedOfficerId !== officer.id) {
    const to = app.status === 'SUBMITTED' ? 'UNDER_REVIEW' : app.status;
    const reassigning = app.assignedOfficerId !== null;
    const comment = reassigning
      ? `Reassigned from ${app.assignedOfficer?.name ?? 'another officer'} to ${officer.name}`
      : `Assigned to ${officer.name}`;
    const actor = await actorFor(auth);
    await prisma.$transaction(async (tx) => {
      // Nobody else changed the case officer since we read it (two admins at once).
      const { count } = await tx.application.updateMany({
        where: { id, assignedOfficerId: app.assignedOfficerId },
        data: { assignedOfficerId: officer.id },
      });
      if (count === 0) throw new AppError(409, 'Someone else just updated this application. Reload the page and check it again.');
      await applyStatusChange(tx, app, to, actor, { action: reassigning ? 'REASSIGNED' : 'ASSIGNED', comment });
    });
    if (to !== app.status) notify(app, app.status, to, actor, comment);
  }

  const fresh = await prisma.application.findUnique({ where: { id }, include: DETAIL_INCLUDE });
  return toDetail(fresh, auth);
};
