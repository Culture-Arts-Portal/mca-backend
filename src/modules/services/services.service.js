// src/modules/services/services.service.js
// Database logic for services. No req/res here, only data.
const prisma = require('../../config/db');

// D16: a soft-deleted service (deletedAt set) is never shown or opened, wherever it's asked for.
exports.listPublished = () =>
  prisma.service.findMany({
    where: { isPublished: true, deletedAt: null },
    select: { id: true, name: true, slug: true, description: true, fee: true },
    orderBy: { name: 'asc' },
  });

exports.getBySlug = (slug) =>
  prisma.service.findFirst({
    where: { slug, deletedAt: null },
    include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } },
  });
  
// ======================================================================
// Admin service builder (Person 5). Only admins reach these (see the routes).
// ======================================================================
const AppError = require('../../utils/AppError');

// GET /api/admin/services: every service, published or not, with how many applications it has.
exports.listAll = () =>
  prisma.service.findMany({
    where: { deletedAt: null },
    orderBy: { name: 'asc' },
    select: {
      id: true, name: true, slug: true, fee: true, isPublished: true, updatedAt: true,
      _count: { select: { applications: true, workflowSteps: true } },
    },
  });

// GET /api/admin/services/:id: one service, ready to load into the builder.
exports.getById = async (rawId) => {
  const id = Number(rawId);
  const service = Number.isInteger(id)
    ? await prisma.service.findFirst({ where: { id, deletedAt: null }, include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } } })
    : null;
  if (!service) throw new AppError(404, 'Service not found');
  return service;
};

// Prisma error P2002 = a unique column (here: slug) already has this value.
function slugTaken(err) {
  if (err.code === 'P2002') throw new AppError(409, 'A service with this slug already exists');
  throw err;
}

// POST /api/services   (data already checked by services.validation.js)
// D4: the new service's form is kept as its first version, approved by the admin who made it.
exports.create = ({ steps, ...data }, adminId) =>
  prisma.service
    .create({
      data: {
        ...data,
        workflowSteps: { create: steps },
        formVersions: { create: approvedVersion(data.formSchema.version, data.formSchema, adminId) },
      },
      include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } },
    })
    .catch(slugTaken);

// PUT /api/services/:id   (replaces the whole service, like the seed script does)
// D4: if the admin changed the form, it's kept as the next version, approved by them (an admin's
// own change needs no second approval). The live form always carries its version number.
exports.update = async (rawId, { steps, ...data }, adminId) => {
  const existing = await exports.getById(rawId);
  const formChanged = !sameForm(existing.formSchema, data.formSchema);
  if (formChanged) data.formSchema = { ...data.formSchema, version: (await latestVersion(existing.id)) + 1 };
  else data.formSchema = existing.formSchema;

  // Changing the approval steps while applications are mid-review would leave them
  // pointing at steps that no longer exist, so we refuse until those are finished.
  const sameSteps =
    existing.workflowSteps.length === steps.length &&
    existing.workflowSteps.every((s, i) => s.name === steps[i].name && s.roleRequired === steps[i].roleRequired);
  if (!sameSteps) {
    const open = await prisma.application.count({
      where: { serviceId: existing.id, status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
    });
    if (open > 0) {
      throw new AppError(409, `${open} application(s) are still in review. Finish them before changing the approval steps.`);
    }
  }

  return prisma.service
    .update({
      where: { id: existing.id },
      data: {
        ...data,
        ...(!sameSteps && { workflowSteps: { deleteMany: {}, create: steps } }),
        ...(formChanged && { formVersions: { create: approvedVersion(data.formSchema.version, data.formSchema, adminId) } }),
      },
      include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } },
    })
    .catch(slugTaken);
};

// ======================================================================
// D4 (amended 2 Dec): form versions. Every version of a service's form is kept in form_versions.
// A case officer proposes a change (PENDING_APPROVAL); the admin approves it (it goes live as
// services.form_schema) or returns it (DRAFT). Applications keep the version they started on.
// ======================================================================
const { checkFormSchema } = require('./services.validation');

const approvedVersion = (version, formSchema, adminId) => ({
  version, formSchema, status: 'APPROVED', changedById: adminId ?? null, approvedById: adminId ?? null, approvedAt: new Date(),
});

// Same form, apart from its version number? Compared key by key: PostgreSQL stores JSON with its keys
// in its own order, so two identical forms don't always print the same.
const canonical = (v) => (Array.isArray(v) ? v.map(canonical)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
const sameForm = (a, b) => JSON.stringify(canonical({ ...a, version: 0 })) === JSON.stringify(canonical({ ...b, version: 0 }));

async function latestVersion(serviceId, db = prisma) {
  const { _max } = await db.formVersion.aggregate({ where: { serviceId }, _max: { version: true } });
  return _max.version || 0;
}

const VERSION_FIELDS = {
  id: true, version: true, status: true, createdAt: true, approvedAt: true,
  changedBy: { select: { id: true, name: true } }, approvedBy: { select: { id: true, name: true } },
};

// GET /api/services/:id/form-versions   (staff): newest first, without the forms themselves
exports.listVersions = async (rawId) => {
  const service = await exports.getById(rawId);
  return prisma.formVersion.findMany({ where: { serviceId: service.id }, orderBy: { version: 'desc' }, select: VERSION_FIELDS });
};

// GET /api/services/:id/form-versions/:version   (staff): one version, with its form
exports.getVersion = async (rawId, rawVersion) => {
  const service = await exports.getById(rawId);
  const found = await prisma.formVersion.findUnique({
    where: { serviceId_version: { serviceId: service.id, version: Number(rawVersion) || 0 } },
    select: { ...VERSION_FIELDS, formSchema: true },
  });
  if (!found) throw new AppError(404, 'Form version not found');
  return found;
};

// POST /api/services/:id/form-versions   (case officer or admin) body: { formSchema }
// Kept as the next version, waiting for the admin. One change waits at a time.
exports.proposeVersion = async (rawId, formSchema, auth) => {
  const service = await exports.getById(rawId);
  checkFormSchema(formSchema, service.isPublished);   // 400 for the first problem, as in the builder
  if (sameForm(service.formSchema, formSchema)) throw new AppError(400, 'This is the same as the live form: change something first');

  return prisma.$transaction(async (tx) => {
    const waiting = await tx.formVersion.findFirst({ where: { serviceId: service.id, status: 'PENDING_APPROVAL' } });
    if (waiting) throw new AppError(409, `Version ${waiting.version} is already waiting for approval. Ask an administrator to approve or return it first.`);
    const version = (await latestVersion(service.id, tx)) + 1;
    return tx.formVersion.create({
      data: { serviceId: service.id, version, formSchema: { ...formSchema, version }, status: 'PENDING_APPROVAL', changedById: auth.userId },
      select: VERSION_FIELDS,
    });
  }).catch((err) => {
    if (err.code === 'P2002') throw new AppError(409, 'Someone else just saved a version of this form. Reload and try again.');
    throw err;
  });
};

// Find a version that is waiting for approval, or say why it can't be decided
async function waitingVersion(tx, serviceId, rawVersion) {
  const found = await tx.formVersion.findUnique({ where: { serviceId_version: { serviceId, version: Number(rawVersion) || 0 } } });
  if (!found) throw new AppError(404, 'Form version not found');
  if (found.status !== 'PENDING_APPROVAL') throw new AppError(409, `Version ${found.version} is ${found.status}, not waiting for approval`);
  return found;
}

// PATCH /api/services/:id/form-versions/:version/approve   (admin): it goes live
exports.approveVersion = async (rawId, rawVersion, auth) => {
  const service = await exports.getById(rawId);
  return prisma.$transaction(async (tx) => {
    const found = await waitingVersion(tx, service.id, rawVersion);
    const { count } = await tx.formVersion.updateMany({
      where: { id: found.id, status: 'PENDING_APPROVAL' },
      data: { status: 'APPROVED', approvedById: auth.userId, approvedAt: new Date() },
    });
    if (count === 0) throw new AppError(409, 'Someone else just decided this version. Reload and check it again.');
    await tx.service.update({ where: { id: service.id }, data: { formSchema: found.formSchema } });   // live from now on
    return tx.formVersion.findUnique({ where: { id: found.id }, select: VERSION_FIELDS });
  });
};

// PATCH /api/services/:id/form-versions/:version/return   (admin): back to DRAFT, not live
exports.returnVersion = async (rawId, rawVersion) => {
  const service = await exports.getById(rawId);
  return prisma.$transaction(async (tx) => {
    const found = await waitingVersion(tx, service.id, rawVersion);
    await tx.formVersion.update({ where: { id: found.id }, data: { status: 'DRAFT' } });
    return tx.formVersion.findUnique({ where: { id: found.id }, select: VERSION_FIELDS });
  });
};

// The form an application was started on (D4): that version if it's kept, else the live form.
exports.formForApplication = async (service, formVersion, db = prisma) => {
  if (!formVersion) return service.formSchema;
  const kept = await db.formVersion.findUnique({
    where: { serviceId_version: { serviceId: service.id, version: formVersion } }, select: { formSchema: true },
  });
  return kept?.formSchema ?? service.formSchema;
};

// ======================================================================
// D16 (amended 2 Dec): soft delete. DELETE /api/services/:id   (admin)
// A service with applications is never really deleted: it's hidden (deleted_at) and unpublished,
// and all its rows stay. A service nobody has applied for is deleted for real (with its steps and
// form versions).
// ======================================================================
exports.remove = async (rawId) => {
  const service = await exports.getById(rawId);   // 404 if unknown or already deleted
  const applications = await prisma.application.count({ where: { serviceId: service.id } });
  if (applications > 0) {
    await prisma.service.update({ where: { id: service.id }, data: { deletedAt: new Date(), isPublished: false } });
    return { id: service.id, deleted: 'hidden', applications };
  }
  await prisma.service.delete({ where: { id: service.id } });
  return { id: service.id, deleted: 'removed', applications: 0 };
};
