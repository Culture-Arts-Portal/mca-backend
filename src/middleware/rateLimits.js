// src/middleware/rateLimits.js
// Limits how often one IP address can try to log in or register (API.md, "Rate limits").
const { rateLimit } = require('express-rate-limit');
const AppError = require('../utils/AppError');

// Over the limit: say how many seconds to wait, then answer through errorHandler like every other error.
const tooMany = (message) => (req, res, next) => {
  const seconds = Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000);
  res.set('Retry-After', String(Math.max(seconds, 1)));
  next(new AppError(429, message));
};

// 10 FAILED tries per 15 minutes. A successful login (status below 400) is not counted.
const loginLimit = () => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: tooMany('Too many attempts. Please wait 15 minutes and try again.'),
});

// Each door gets its own counter, as in API.md.
exports.loginLimiter = loginLimit();
exports.staffLoginLimiter = loginLimit();

// 5 accounts per hour. Only a created account counts; a form sent back with a mistake does not.
exports.registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  skipFailedRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: tooMany('Too many accounts created. Please try again in an hour.'),
});

// Change password: 5 failed tries per 15 minutes, so a stolen token can't be used to guess the password.
exports.changePasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: tooMany('Too many attempts. Please wait 15 minutes and try again.'),
});

// Forgot password: 5 requests per hour, counted EVERY time (the answer is always 200, so there's no "failed" to skip).
// Stops someone flooding a person's inbox with reset emails.
exports.forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: tooMany('Too many requests. Please try again in an hour.'),
});

// Reset password: 10 failed tries per 15 minutes, so nobody can guess reset codes.
exports.resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: tooMany('Too many attempts. Please wait 15 minutes and try again.'),
});