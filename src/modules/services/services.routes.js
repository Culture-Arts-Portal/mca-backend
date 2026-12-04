// src/modules/services/services.routes.js
// Maps URLs to controller functions. Mounted at /api/services in src/routes/index.js.
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const requireActiveAccount = require('../../middleware/requireActiveAccount');
const controller = require('./services.controller');

// Public
router.get('/', controller.list);
router.get('/:slug', controller.getBySlug);

// Admin service builder (Person 5)
router.post('/', requireAuth, requireActiveAccount, requireRole('ADMIN'), controller.create);
router.put('/:id', requireAuth, requireActiveAccount, requireRole('ADMIN'), controller.update);

module.exports = router;
