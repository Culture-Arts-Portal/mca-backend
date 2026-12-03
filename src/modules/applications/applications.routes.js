// src/modules/applications/applications.routes.js
// Mounted at /api/applications in src/routes/index.js.
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');   // Person 2: checks the login token, sets req.auth
const requireRole = require('../../middleware/requireRole');   // Person 2: checks req.auth.role
const controller = require('./applications.controller');

const staffOnly = requireRole(['OFFICER', 'ADMIN'], 'Only ministry staff can do this');

router.post('/', requireAuth, requireRole('CITIZEN', 'Only citizens can apply'), controller.create);
router.get('/mine', requireAuth, requireRole('CITIZEN'), controller.mine);

// Back office (Person 5). ORDER MATTERS: fixed paths like '/queue' (and '/mine' later)
// must come BEFORE '/:referenceNo', or Express would treat "queue" as a reference number.
router.get('/queue', requireAuth, staffOnly, controller.queue);
router.get('/:id/history', requireAuth, controller.history);
router.patch('/:id/status', requireAuth, staffOnly, controller.updateStatus);
router.get('/:referenceNo', requireAuth, controller.getOne);
router.put('/:referenceNo/resubmit', requireAuth, requireRole('CITIZEN', 'Only citizens can resubmit'), controller.resubmit);

module.exports = router;
