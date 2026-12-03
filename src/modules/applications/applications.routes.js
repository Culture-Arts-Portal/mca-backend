// src/modules/applications/applications.routes.js
// Mounted at /api/applications in src/routes/index.js.
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');   // Person 2: checks the login token, sets req.auth
const requireRole = require('../../middleware/requireRole');   // Person 2: checks req.auth.role
const requireActiveAccount = require('../../middleware/requireActiveAccount');   // refuses suspended accounts, refreshes the role
const controller = require('./applications.controller');

const staffOnly = requireRole(['OFFICER', 'ADMIN'], 'Only ministry staff can do this');

router.post('/', requireAuth, requireRole('CITIZEN', 'Only citizens can apply'), controller.create);
router.get('/mine', requireAuth, requireRole('CITIZEN'), controller.mine);

// Back office (Person 5). ORDER MATTERS: fixed paths like '/queue' (and '/mine' later)
// must come BEFORE '/:referenceNo', or Express would treat "queue" as a reference number.
router.get('/queue', requireAuth, requireActiveAccount, staffOnly, controller.queue);
router.get('/:id/history', requireAuth, requireActiveAccount, controller.history);
router.patch('/:id/status', requireAuth, requireActiveAccount, staffOnly, controller.updateStatus);
router.patch('/:id/assign', requireAuth, requireActiveAccount, requireRole('ADMIN', 'Only administrators assign cases'), controller.assign);
router.get('/:referenceNo', requireAuth, requireActiveAccount, controller.getOne);
router.put('/:referenceNo/resubmit', requireAuth, requireRole('CITIZEN', 'Only citizens can resubmit'), controller.resubmit);

module.exports = router;
