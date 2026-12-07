// src/modules/auth/auth.service.js
// The auth logic: hashing, saving users and making tokens. No req/res in here.
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const prisma = require('../../config/db');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const mailer = require('../notifications/mailer');

const BCRYPT_COST = 12;

// The only user fields that may ever leave the server. passwordHash is NOT here.
const PUBLIC_USER = { id: true, name: true, email: true, phone: true, role: true };

function signToken(user) {
  return jwt.sign(
    { sub: String(user.id), role: user.role },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn, algorithm: 'HS256' }
  );
}

exports.register = async ({ name, email, password, phone }) => {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

  let user;
  try {
    user = await prisma.user.create({
      data: { name, email, phone, passwordHash },
      select: PUBLIC_USER,
    });
  } catch (err) {
    if (err.code === 'P2002') {
      throw new AppError(409, 'An account with this email already exists');
    }
    throw err;
  }

  return { token: signToken(user), user };
};

exports.signToken = signToken;   // login (step 6) will reuse it

// A real bcrypt hash of a throwaway string. Used when the email is unknown,
// so a wrong email takes as long as a wrong password (no timing leak).
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing-only', BCRYPT_COST);

// Two doors, one check (Person 5: separate staff login).
//   POST /api/auth/login        -> portal 'citizen': citizens only
//   POST /api/auth/staff/login  -> portal 'staff':   officers and admins only
// The portal is only checked AFTER the password is right, so it never reveals
// which emails exist.
const STAFF_ROLES = ['OFFICER', 'ADMIN'];

exports.login = async ({ email, password }, portal = 'citizen') => {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { ...PUBLIC_USER, passwordHash: true, suspendedAt: true, deletedAt: true },   // the one place we need the hash
  });

  // A deleted account answers exactly like an unknown email: same message, same bcrypt time.
  const passwordOk = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || user.deletedAt || !passwordOk) {
    throw new AppError(401, 'Email or password is incorrect');
  }

  const isStaff = STAFF_ROLES.includes(user.role);
  if (portal === 'staff' && !isStaff) {
    throw new AppError(403, 'This sign-in is for ministry staff only. Citizens log in on the main site.');
  }
  if (portal === 'citizen' && isStaff) {
    throw new AppError(403, 'Staff accounts sign in on the staff portal.');
  }

  // Suspended by an administrator (checked after the password, like the portal check).
  if (user.suspendedAt) {
    throw new AppError(403, 'This account is suspended. Contact an administrator.');
  }

  const { passwordHash, suspendedAt, deletedAt, ...publicUser } = user;        // drop the hash before it leaves
  return { token: signToken(publicUser), user: publicUser };
};
exports.getMe = async (userId) => {
  const user = await prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { ...PUBLIC_USER, suspendedAt: true } });
  if (!user || user.suspendedAt) {
    throw new AppError(401, 'Please log in');   // the pass is real, but the account was deleted or suspended
  }
  const { suspendedAt, ...publicUser } = user;
  return publicUser;
};

// PATCH /api/auth/password
exports.changePassword = async (userId, { currentPassword, newPassword }) => {
  // Read the user fresh: the token may belong to an account that was deleted since.
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { ...PUBLIC_USER, passwordHash: true },
  });
  if (!user) {
    throw new AppError(401, 'Please log in');
  }

  // Prove it's really the owner before changing anything.
  const currentOk = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!currentOk) {
    throw new AppError(400, 'Current password is incorrect');
  }
  // currentPassword is now known to be right, so comparing the two strings is enough.
  if (newPassword === currentPassword) {
    throw new AppError(400, 'New password must be different from the current one');
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });

  const { passwordHash: oldHash, ...publicUser } = user;   // the hash never leaves the server
  return { token: signToken(publicUser), user: publicUser };
};


// ---------- Forgot / reset password ----------

const RESET_MINUTES = 30;
const INVALID_LINK = 'This reset link is invalid or has expired. Please ask for a new one.';

// The fingerprint we store. The code itself is never saved.
function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

// POST /api/auth/forgot-password
// Always finishes quietly: the controller gives the same answer whether or not the email exists.
exports.forgotPassword = async ({ email }) => {
  const user = await prisma.user.findFirst({
    where: { email, deletedAt: null },
    select: { id: true, name: true, email: true },
  });
  if (!user) return;   // unknown or deleted: do nothing, say nothing

  const token = crypto.randomBytes(32).toString('hex');   // 64 random characters, 0-9 a-f
  const now = new Date();

  await prisma.$transaction([
    // Asking again cancels any older code, so only the newest link works.
    prisma.passwordReset.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now },
    }),
    prisma.passwordReset.create({
      data: {
        userId: user.id,
        tokenHash: sha256(token),
        expiresAt: new Date(now.getTime() + RESET_MINUTES * 60 * 1000),
      },
    }),
  ]);

  // No "await": the answer goes back to the browser without waiting for the email,
  // so a known email isn't slower than an unknown one. sendMail never throws.
  sendResetEmail(user, token);
};

function sendResetEmail(user, token) {
  // After "#" the code stays in the browser: it is never sent to a server or written in its logs.
  const link = `${env.passwordResetUrl}#token=${token}`;
  return mailer.sendMail({
    kind: 'password-reset',
    to: user.email,
    subject: 'Reset your password',
    text: [
      `Hello ${user.name},`,
      '',
      'We received a request to reset the password of your Ministry of Culture and Arts e-services account.',
      `Open this link within ${RESET_MINUTES} minutes to choose a new password:`,
      link,
      '',
      'The link works once. If you did not ask for this, ignore this email: your password has not changed.',
      '',
      'SPECIMEN: this email comes from a student project and has no legal value.',
    ].join('\n'),
  });
}

// POST /api/auth/reset-password
exports.resetPassword = async ({ token, newPassword }) => {
  const reset = await prisma.passwordReset.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: { deletedAt: true } } },
  });
  // Not found, used, expired or account deleted: all get the SAME answer.
  if (!reset || reset.usedAt || reset.expiresAt <= new Date() || reset.user.deletedAt) {
    throw new AppError(400, INVALID_LINK);
  }

  // bcrypt is slow, so do it before the transaction (keep transactions short).
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);

  await prisma.$transaction(async (tx) => {
    // Claim the code: only succeeds if it is STILL unused. If two requests arrive at the
    // same moment with the same code, only one can win this; the other gets count 0.
    const claimed = await tx.passwordReset.updateMany({
      where: { id: reset.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new AppError(400, INVALID_LINK);   // throwing inside undoes the whole transaction
    }
    await tx.user.update({ where: { id: reset.userId }, data: { passwordHash } });
    // Cancel any other open codes for this person too.
    await tx.passwordReset.updateMany({
      where: { userId: reset.userId, usedAt: null },
      data: { usedAt: new Date() },
    });
  });
};