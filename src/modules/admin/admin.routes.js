// src/modules/admin/admin.routes.js
// Admin-only reads for the back office. Mounted at /api/admin in src/routes/index.js.
// Every route in this file needs an ADMIN token, so the guard is added once, at the top.
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const controller = require('./admin.controller');

router.use(requireAuth, requireRole('ADMIN'));

router.get('/stats', controller.stats);
router.get('/services', controller.listServices);
router.get('/services/:id', controller.getService);

module.exports = router;
