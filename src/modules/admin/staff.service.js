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
const STAFF_FIELDS = { id: true, name: true, email: true, phone: true, role: true, createdAt: true };   // never passwordHash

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

// PATCH /api/admin/staff/:id   body: { role: 'OFFICER' | 'ADMIN' }
exports.changeRole = async (rawId, role, auth) => {
  if (!STAFF_ROLES.includes(role)) throw new AppError(400, 'Role must be OFFICER or ADMIN');
  const id = Number(rawId);
  if (!Number.isInteger(id)) throw new AppError(404, 'Staff member not found');

  // Nobody changes their own role: an admin could lock themselves (and everyone) out.
  if (id === auth.userId) throw new AppError(400, 'You can’t change your own role. Ask another administrator.');

  const user = await prisma.user.findFirst({ where: { id, deletedAt: null }, select: STAFF_FIELDS });
  if (!user || !STAFF_ROLES.includes(user.role)) throw new AppError(404, 'Staff member not found');
  if (user.role === role) return user;

  // There must always be at least one administrator left.
  if (user.role === 'ADMIN') {
    const admins = await prisma.user.count({ where: { role: 'ADMIN', deletedAt: null } });   // only live admins count
    if (admins <= 1) throw new AppError(409, 'There must always be at least one administrator');
  }

  return prisma.user.update({ where: { id }, data: { role }, select: STAFF_FIELDS });
};
