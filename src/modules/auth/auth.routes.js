// src/modules/auth/auth.routes.js
// Maps URLs to controller functions. Mounted at /api/auth in src/routes/index.js.
const requireAuth = require('../../middleware/requireAuth');
const { loginLimiter, staffLoginLimiter, registerLimiter, changePasswordLimiter, forgotPasswordLimiter, resetPasswordLimiter } = require('../../middleware/rateLimits');
const router = require('express').Router();
const controller = require('./auth.controller');


router.post('/register', registerLimiter, controller.register);
router.post('/login', loginLimiter, controller.login);                     // citizens
router.post('/staff/login', staffLoginLimiter, controller.staffLogin);    // officers and admins   
router.get('/me', requireAuth, controller.me);
router.patch('/password', requireAuth, changePasswordLimiter, controller.changePassword);
router.post('/forgot-password', forgotPasswordLimiter, controller.forgotPassword);
router.post('/reset-password', resetPasswordLimiter, controller.resetPassword);

module.exports = router;
