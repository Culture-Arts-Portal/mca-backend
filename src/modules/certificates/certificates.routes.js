// src/modules/certificates/certificates.routes.js
// Mounted twice in src/routes/index.js (Person 6):
//   /api/verify        the public check (what the GS3 QR code opens), rate-limited
//   /api/certificates  revoke (admin) and the GS3 PDF (owner, assigned officer, admin)
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const controller = require('./certificates.controller');

// The only public endpoint with data behind it: limit how fast one address can try codes, so codes
// can't be guessed by trying many. (Behind a proxy in production, set Express "trust proxy" so the
// real client address is used.)
const verifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30, // 30 checks a minute per address: plenty for people, useless for guessing 128-bit codes
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ success: false, data: null, message: 'Too many checks, try again later' }),
});

const verifyRouter = express.Router();
verifyRouter.get('/:code', verifyLimiter, controller.verify);

const certificatesRouter = express.Router();
certificatesRouter.patch('/:id/revoke', requireAuth, requireRole('ADMIN', 'Only an admin can revoke a certificate'), controller.revoke);
certificatesRouter.get('/:id/pdf', requireAuth, controller.pdf);

module.exports = { verifyRouter, certificatesRouter, verifyLimiter };
