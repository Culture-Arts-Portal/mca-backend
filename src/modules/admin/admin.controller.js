// src/modules/admin/admin.controller.js
const adminService = require('./admin.service');
const servicesService = require('../services/services.service');
const { ok } = require('../../utils/respond');

// GET /api/admin/stats
exports.stats = async (req, res) => {
  ok(res, await adminService.stats(), 'Stats retrieved');
};

// GET /api/admin/services   (published AND unpublished)
exports.listServices = async (req, res) => {
  ok(res, await servicesService.listAll(), 'Services retrieved');
};

// GET /api/admin/services/:id
exports.getService = async (req, res) => {
  ok(res, await servicesService.getById(req.params.id), 'Service retrieved');
};
