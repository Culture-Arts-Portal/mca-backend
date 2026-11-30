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
  const data = await servicesService.create(input);     // throws 409 if the slug is taken
  ok(res, data, 'Service created', 201);
};

// PUT /api/services/:id   (admin)
exports.update = async (req, res) => {
  const input = validateService(req.body);
  const data = await servicesService.update(req.params.id, input);
  ok(res, data, 'Service saved');
};
