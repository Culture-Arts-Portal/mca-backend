// src/modules/services/services.controller.js
// Handles the HTTP request and response, and calls the service layer.
// Uses the shared helpers, so every module answers in the same shape:
//   ok()     -> { success: true, data, message }
//   AppError -> the error handler turns it into { success: false, data: null, message }
const servicesService = require('./services.service');
const validateService = require('./services.validation');
const { ok } = require('../../utils/respond');
const AppError = require('../../utils/AppError');

// GET /api/services
exports.list = async (req, res) => {
  const data = await servicesService.listPublished();
  ok(res, data, 'Services retrieved');
};

// GET /api/services/:slug
exports.getBySlug = async (req, res) => {
  const data = await servicesService.getBySlug(req.params.slug);
  if (!data) {
    throw new AppError(404, 'Service not found');
  }
  ok(res, data, 'Service retrieved');
};

// ---------- Admin service builder (Person 5) ----------

// POST /api/services   (admin)
exports.create = async (req, res) => {
  const input = validateService(req.body);              // throws 400 if bad
  const data = await servicesService.create(input, req.auth.userId);   // throws 409 if the slug is taken
  ok(res, data, 'Service created', 201);
};

// PUT /api/services/:id   (admin)
exports.update = async (req, res) => {
  const input = validateService(req.body);
  const data = await servicesService.update(req.params.id, input, req.auth.userId);
  ok(res, data, 'Service saved');
};

// DELETE /api/services/:id   (admin). D16: hidden if it has applications, deleted for real if not.
exports.remove = async (req, res) => {
  const data = await servicesService.remove(req.params.id);
  ok(res, data, data.deleted === 'hidden'
    ? `Service hidden: it has ${data.applications} application(s), so it is kept but no longer offered`
    : 'Service deleted');
};

// ---------- Form versions (D4) ----------

// GET /api/services/:id/form-versions   (staff)
exports.listVersions = async (req, res) => {
  ok(res, await servicesService.listVersions(req.params.id), 'Form versions retrieved');
};

// GET /api/services/:id/form-versions/:version   (staff)
exports.getVersion = async (req, res) => {
  ok(res, await servicesService.getVersion(req.params.id, req.params.version), 'Form version retrieved');
};

// POST /api/services/:id/form-versions   (case officer or admin)   body: { formSchema }
exports.proposeVersion = async (req, res) => {
  const data = await servicesService.proposeVersion(req.params.id, req.body?.formSchema, req.auth);
  ok(res, data, `Version ${data.version} saved and waiting for an administrator's approval`, 201);
};

// PATCH /api/services/:id/form-versions/:version/approve   (admin)
exports.approveVersion = async (req, res) => {
  const data = await servicesService.approveVersion(req.params.id, req.params.version, req.auth);
  ok(res, data, `Version ${data.version} approved: it is now the live form`);
};

// PATCH /api/services/:id/form-versions/:version/return   (admin)
exports.returnVersion = async (req, res) => {
  const data = await servicesService.returnVersion(req.params.id, req.params.version);
  ok(res, data, `Version ${data.version} returned to draft`);
};
