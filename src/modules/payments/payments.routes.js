// src/modules/payments/payments.routes.js
// Maps URLs to controller functions. Mounted at /api/payments in src/routes/index.js. (Person 6)
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const controller = require('./payments.controller');

router.post('/:id/mock-pay', requireAuth, requireRole('CITIZEN', 'Only citizens can pay'), controller.mockPay);
router.patch('/:id/verify', requireAuth, requireRole(['OFFICER', 'ADMIN'], 'Only the assigned case officer can verify this payment'), controller.verify);

module.exports = router;
