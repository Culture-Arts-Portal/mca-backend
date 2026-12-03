// src/modules/auth/auth.controller.js
// Reads the request, calls validation and the service, sends the answer.
const authService = require('./auth.service');
const { ok } = require('../../utils/respond');
const { validateRegister, validateLogin, validateChangePassword } = require('./auth.validation');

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