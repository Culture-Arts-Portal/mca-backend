// src/modules/documents/documents.routes.js
// Maps URLs to controller functions. Mounted at /api/documents in src/routes/index.js. (Person 6)
const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const { readUpload } = require('./upload');
const controller = require('./documents.controller');

// Security check G2: besides the cap of 30 waiting uploads, one citizen can't send uploads faster than
// 30 a minute (each can carry 10 files of 2 MB). Counted per account, not per address, because it runs
// after the login check; refused BEFORE the files are read.
const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  keyGenerator: (req) => `user:${req.auth.userId}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ success: false, data: null, message: 'Too many uploads, try again in a minute' }),
});

// Citizens upload before submitting; the ids go into formData (API.md, "How a file gets onto an application").
// requireAuth, requireRole and the rate limit run BEFORE readUpload, so nobody can make the server read a
// file without logging in, or read files faster than the limit.
router.post('/', requireAuth, requireRole('CITIZEN', 'Only citizens can upload application files'), uploadLimiter, readUpload, controller.upload);

// Download: the owner, the assigned case officer and admins (A5). The rule is in downloadAccess.js.
router.get('/:id', requireAuth, controller.download);

// The owner removes a wrong upload, only while it isn't part of an application
router.delete('/:id', requireAuth, controller.remove);

module.exports = router;
module.exports.uploadLimiter = uploadLimiter; // tests reset it between cases
