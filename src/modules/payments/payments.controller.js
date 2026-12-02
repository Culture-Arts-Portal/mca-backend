// src/modules/payments/payments.controller.js
// HTTP in, HTTP out. The rules are in payments.service.js.
const paymentsService = require('./payments.service');
const { ok } = require('../../utils/respond');

// POST /api/payments/:id/mock-pay   (citizen, owner)   body: { method: "MOCK" }
exports.mockPay = async (req, res) => {
  const data = await paymentsService.mockPay({ auth: req.auth, id: req.params.id, method: req.body?.method });
  ok(res, data, 'Payment received');
};

// PATCH /api/payments/:id/verify   (assigned case officer, admin)
exports.verify = async (req, res) => {
  const data = await paymentsService.verify({ auth: req.auth, id: req.params.id });
  ok(res, data, 'Payment verified');
};
