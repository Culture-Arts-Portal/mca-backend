// src/modules/applications/applications.controller.js
// Reads the request, calls the service, sends the answer.
const applicationsService = require('./applications.service');
const { ok } = require('../../utils/respond');

// POST /api/applications
exports.create = async (req, res) => {
  const { serviceSlug, formData, declaration } = req.body ?? {};
  const data = await applicationsService.create({ userId: req.auth.userId, serviceSlug, formData, declaration });
  ok(res, data, 'Application submitted', 201);
};

// PUT /api/applications/:referenceNo/resubmit   (the citizen who owns it, while REVERTED)
exports.resubmit = async (req, res) => {
  const { formData, declaration } = req.body ?? {};
  const data = await applicationsService.resubmit({
    userId: req.auth.userId, referenceNo: req.params.referenceNo, formData, declaration,
  });
  ok(res, data, 'Application resubmitted');
};

// GET /api/applications/mine
exports.mine = async (req, res) => {
  const data = await applicationsService.listMine(req.auth.userId);   // the user comes from the token
  ok(res, data, 'Applications retrieved');
};

// ---------- Back office (Person 5) ----------

// GET /api/applications/queue?status=SUBMITTED,UNDER_REVIEW&service=event-permit   (officer/admin)
exports.queue = async (req, res) => {
  const data = await applicationsService.queue({
    auth: req.auth,
    status: req.query.status,
    service: req.query.service,
  });
  ok(res, data, 'Queue retrieved');
};

// GET /api/applications/:referenceNo   (owner, officer or admin)
exports.getOne = async (req, res) => {
  const data = await applicationsService.getByReference(req.params.referenceNo, req.auth);
  ok(res, data, 'Application retrieved');
};

// GET /api/applications/:id/history   (owner, officer or admin)
exports.history = async (req, res) => {
  const data = await applicationsService.history(req.params.id, req.auth);
  ok(res, data, 'History retrieved');
};

// PATCH /api/applications/:id/status   (officer/admin)
exports.updateStatus = async (req, res) => {
  const data = await applicationsService.updateStatus(req.params.id, req.body ?? {}, req.auth);
  ok(res, data, `Application ${data.status.toLowerCase().replace('_', ' ')}`);
};

// PATCH /api/applications/:id/assign   (administrators)
exports.assign = async (req, res) => {
  const data = await applicationsService.assign(req.params.id, req.body?.officerId, req.auth);
  ok(res, data, `Assigned to ${data.assignedOfficer?.name}`);
};
