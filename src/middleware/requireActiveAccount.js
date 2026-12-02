// src/middleware/requireActiveAccount.js
// Goes AFTER requireAuth on staff routes. A login token lasts 1 hour, so without this a staff member
// suspended (or demoted) by an administrator could keep working until their token ran out.
// It reads the account fresh from the database:
//   - deleted or suspended  -> 401 "Please log in" (the frontend then signs them out; the staff
//                              login refuses suspended accounts)
//   - otherwise             -> req.auth.role is replaced by the CURRENT role, so a role change by an
//                              administrator applies immediately, before requireRole runs.
const prisma = require('../config/db');
const AppError = require('../utils/AppError');

module.exports = async (req, res, next) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth.userId },
    select: { role: true, suspendedAt: true, deletedAt: true },
  });
  if (!user || user.suspendedAt || user.deletedAt) throw new AppError(401, 'Please log in');
  req.auth.role = user.role;
  next();
};
