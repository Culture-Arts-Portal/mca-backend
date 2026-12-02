// src/modules/certificates/certificates.controller.js
// HTTP in, HTTP out. The rules are in certificates.service.js.
const certificatesService = require('./certificates.service');
const { sendStoredFile } = require('../documents/documents.controller');
const { ok } = require('../../utils/respond');

// GET /api/verify/:code   (public)
exports.verify = async (req, res) => {
  const data = await certificatesService.verify(req.params.code);
  res.set('Cache-Control', 'no-store'); // a revocation must show at once, never from a cache
  ok(res, data, 'Certificate found');
};

// PATCH /api/certificates/:id/revoke   (admin)   body: { reason }
exports.revoke = async (req, res) => {
  const data = await certificatesService.revoke({ auth: req.auth, id: req.params.id, reason: req.body?.reason });
  ok(res, data, 'Certificate revoked');
};

// GET /api/certificates/:id/pdf   (owner, assigned case officer, admin)
exports.pdf = async (req, res) => {
  const file = await certificatesService.getPdf({ auth: req.auth, id: req.params.id });
  await sendStoredFile(res, file, `certificate ${req.params.id}`);
};
