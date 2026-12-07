// src/modules/auth/auth.controller.js
// Reads the request, calls validation and the service, sends the answer.
const authService = require('./auth.service');
const { ok } = require('../../utils/respond');
const { validateRegister, validateLogin, validateChangePassword, validateForgotPassword, validateResetPassword } = require('./auth.validation');

// POST /api/auth/register
exports.register = async (req, res) => {
  const input = validateRegister(req.body);          // throws 400 if bad
  const data = await authService.register(input);    // throws 409 if email taken
  ok(res, data, 'Account created', 201);
};
// POST /api/auth/login
exports.login = async (req, res) => {
  const input = validateLogin(req.body);
  const data = await authService.login(input);
  ok(res, data, 'Logged in');            // 200 is the default
};
// POST /api/auth/staff/login   (officers and admins only)
exports.staffLogin = async (req, res) => {
  const input = validateLogin(req.body);
  const data = await authService.login(input, 'staff');
  ok(res, data, 'Logged in');
};
// GET /api/auth/me
exports.me = async (req, res) => {
  const user = await authService.getMe(req.auth.userId);
  ok(res, { user });
};

// PATCH /api/auth/password   (any logged-in user)
exports.changePassword = async (req, res) => {
  const input = validateChangePassword(req.body);                          // throws 400 if bad
  const data = await authService.changePassword(req.auth.userId, input);   // who: from the token, never the body
  ok(res, data, 'Password changed');
};

// POST /api/auth/forgot-password   (no login: the person forgot their password)
exports.forgotPassword = async (req, res) => {
  const input = validateForgotPassword(req.body);   // throws 400 if no email
  await authService.forgotPassword(input);          // does nothing if the email is unknown
  ok(res, null, "If an account exists for this email, we've sent a link to reset the password.");
};

// POST /api/auth/reset-password
exports.resetPassword = async (req, res) => {
  const input = validateResetPassword(req.body);    // throws 400 if bad
  await authService.resetPassword(input);           // throws 400 if the link is invalid or expired
  ok(res, null, 'Password reset. Please log in with your new password.');
};