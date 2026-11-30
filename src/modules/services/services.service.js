// src/modules/services/services.service.js
// Database logic for services. No req/res here, only data.
const prisma = require('../../config/db');

exports.listPublished = () =>
  prisma.service.findMany({
    where: { isPublished: true },
    select: { id: true, name: true, slug: true, description: true, fee: true },
    orderBy: { name: 'asc' },
  });

exports.getBySlug = (slug) =>
  prisma.service.findUnique({
    where: { slug },
    include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } },
  });
  
// ======================================================================
// Admin service builder (Person 5). Only admins reach these (see the routes).
// ======================================================================
const AppError = require('../../utils/AppError');

// GET /api/admin/services: every service, published or not, with how many applications it has.
exports.listAll = () =>
  prisma.service.findMany({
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
    ? await prisma.service.findUnique({ where: { id }, include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } } })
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
exports.create = ({ steps, ...data }) =>
  prisma.service
    .create({
      data: { ...data, workflowSteps: { create: steps } },
      include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } },
    })
    .catch(slugTaken);

// PUT /api/services/:id   (replaces the whole service, like the seed script does)
exports.update = async (rawId, { steps, ...data }) => {
  const existing = await exports.getById(rawId);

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
      data: { ...data, ...(!sameSteps && { workflowSteps: { deleteMany: {}, create: steps } }) },
      include: { workflowSteps: { orderBy: { stepOrder: 'asc' } } },
    })
    .catch(slugTaken);
};
