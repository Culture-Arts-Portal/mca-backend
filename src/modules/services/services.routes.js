// src/modules/services/services.routes.js
// Maps URLs to controller functions. Mounted at /api/services in src/routes/index.js.
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const controller = require('./services.controller');

// Public
router.get('/', controller.list);
router.get('/:slug', controller.getBySlug);

// Admin service builder (Person 5)
router.post('/', requireAuth, requireRole('ADMIN'), controller.create);
router.put('/:id', requireAuth, requireRole('ADMIN'), controller.update);
router.delete('/:id', requireAuth, requireRole('ADMIN'), controller.remove);   // D16: hidden if it has applications

// Form versions (D4): case officers propose a change, the admin approves it before it goes live
const staffOnly = requireRole(['OFFICER', 'ADMIN'], 'Only ministry staff can do this');
const adminOnly = requireRole('ADMIN', 'Only an administrator can approve form changes');
router.get('/:id/form-versions', requireAuth, staffOnly, controller.listVersions);
router.get('/:id/form-versions/:version', requireAuth, staffOnly, controller.getVersion);
router.post('/:id/form-versions', requireAuth, staffOnly, controller.proposeVersion);
router.patch('/:id/form-versions/:version/approve', requireAuth, adminOnly, controller.approveVersion);
router.patch('/:id/form-versions/:version/return', requireAuth, adminOnly, controller.returnVersion);

module.exports = router;
