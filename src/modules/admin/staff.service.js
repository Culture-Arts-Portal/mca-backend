// src/modules/admin/staff.service.js
// Staff accounts (case officers and administrators). Only administrators reach this file
// (see admin.routes.js). The public POST /auth/register can only ever make CITIZEN accounts,
// so this is the ONLY way a staff account is created.
const bcrypt = require('bcryptjs');
const prisma = require('../../config/db');
const AppError = require('../../utils/AppError');
const { validateRegister } = require('../auth/auth.validation');   // same name/email/password/phone rules as sign-up

const STAFF_ROLES = ['OFFICER', 'ADMIN'];
const BCRYPT_COST = 12;   // same as auth.service.js
const STAFF_FIELDS = { id: true, name: true, email: true, phone: true, role: true, suspendedAt: true, createdAt: true };   // never passwordHash

// GET /api/admin/staff: administrators first, then case officers, by name.
exports.list = () =>
  prisma.user.findMany({
    where: { role: { in: STAFF_ROLES }, deletedAt: null },   // deleted accounts are not staff any more
    select: STAFF_FIELDS,
    orderBy: [{ role: 'desc' }, { name: 'asc' }],
  });

// POST /api/admin/staff   body: { name, email, phone?, role: 'OFFICER' | 'ADMIN', password }
exports.create = async (body = {}) => {
  const { name, email, password, phone } = validateRegister(body);   // throws 400 with the first problem
  if (!STAFF_ROLES.includes(body.role)) throw new AppError(400, 'Role must be OFFICER or ADMIN');

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  try {
    return await prisma.user.create({
      data: { name, email, phone, role: body.role, passwordHash },
      select: STAFF_FIELDS,
    });
  } catch (err) {
    if (err.code === 'P2002') throw new AppError(409, 'An account with this email already exists');
    throw err;
  }
};

// PATCH /api/admin/staff/:id   body: { role?: 'OFFICER' | 'ADMIN', suspended?: true | false }
// Change a staff member's role, suspend their access, or restore it.
exports.update = async (rawId, body = {}, auth) => {
  const { role, suspended } = body;
  if (role === undefined && suspended === undefined) throw new AppError(400, 'Send a role or suspended');
  if (role !== undefined && !STAFF_ROLES.includes(role)) throw new AppError(400, 'Role must be OFFICER or ADMIN');
  if (suspended !== undefined && typeof suspended !== 'boolean') throw new AppError(400, 'suspended must be true or false');

  const id = Number(rawId);
  if (!Number.isInteger(id)) throw new AppError(404, 'Staff member not found');

  // Nobody changes or suspends their own account: an admin could lock everyone out.
  if (id === auth.userId) throw new AppError(400, 'You can’t change your own account. Ask another administrator.');

  const user = await prisma.user.findFirst({ where: { id, deletedAt: null }, select: STAFF_FIELDS });
  if (!user || !STAFF_ROLES.includes(user.role)) throw new AppError(404, 'Staff member not found');

  // There must always be at least one ACTIVE administrator left.
  const losesAdmin = user.role === 'ADMIN' && !user.suspendedAt && (role === 'OFFICER' || suspended === true);
  if (losesAdmin) {
    const activeAdmins = await prisma.user.count({ where: { role: 'ADMIN', suspendedAt: null, deletedAt: null } });   // only live, unsuspended admins count
    if (activeAdmins <= 1) throw new AppError(409, 'There must always be at least one active administrator');
  }

  const suspending = suspended === true && !user.suspendedAt;
  const data = {
    ...(role !== undefined && { role }),
    ...(suspended === true && !user.suspendedAt && { suspendedAt: new Date() }),
    ...(suspended === false && { suspendedAt: null }),
  };

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({ where: { id }, data, select: STAFF_FIELDS });
    let unassignedCases = 0;

    // A suspended officer's open cases go back to the Unassigned list, so an administrator
    // can give them to someone else. Each one gets a history row saying why.
    if (suspending) {
      const open = await tx.application.findMany({
        where: { assignedOfficerId: id, status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } },
        select: { id: true, status: true },
      });
      for (const app of open) {
        await tx.application.update({ where: { id: app.id }, data: { assignedOfficerId: null } });
        await tx.applicationHistory.create({
          data: {
            applicationId: app.id, action: 'UNASSIGNED', fromStatus: app.status, toStatus: app.status,
            actorId: auth.userId, comment: `${user.name}'s account was suspended`,
          },
        });
      }
      unassignedCases = open.length;
    }
    return { ...updated, unassignedCases };
  });
};
