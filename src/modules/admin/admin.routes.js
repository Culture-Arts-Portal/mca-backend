// src/modules/admin/admin.routes.js
// Admin-only reads for the back office. Mounted at /api/admin in src/routes/index.js.
// Every route in this file needs an ADMIN token, so the guard is added once, at the top.
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const requireActiveAccount = require('../../middleware/requireActiveAccount');
const controller = require('./admin.controller');

router.use(requireAuth, requireActiveAccount, requireRole('ADMIN'));

router.get('/stats', controller.stats);
router.get('/services', controller.listServices);
router.get('/services/:id', controller.getService);

// Staff accounts: the only way to create a case officer or administrator
router.get('/staff', controller.listStaff);
router.post('/staff', controller.createStaff);
router.patch('/staff/:id', controller.updateStaff);   // role, suspend, restore

module.exports = router;
