// src/modules/admin/admin.controller.js
const adminService = require('./admin.service');
const servicesService = require('../services/services.service');
const staffService = require('./staff.service');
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

// ---------- Staff accounts (administrators only) ----------

// GET /api/admin/staff
exports.listStaff = async (req, res) => {
  ok(res, await staffService.list(), 'Staff retrieved');
};

// POST /api/admin/staff
exports.createStaff = async (req, res) => {
  const data = await staffService.create(req.body ?? {});
  ok(res, data, 'Staff account created', 201);
};

// PATCH /api/admin/staff/:id   { role } and/or { suspended }
exports.updateStaff = async (req, res) => {
  const data = await staffService.update(req.params.id, req.body ?? {}, req.auth);
  const message = req.body?.suspended === true ? 'Account suspended'
    : req.body?.suspended === false ? 'Account restored' : 'Role updated';
  ok(res, data, message);
};
