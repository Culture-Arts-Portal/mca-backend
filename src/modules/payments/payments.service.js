// src/modules/payments/payments.service.js
// Week 4: invoices, mock payment and the officer's payment check (API.md "Payment endpoints"; D12, A3).
// No req/res here: only data and decisions.
//
//   APPROVED_FOR_PAYMENT -> createInvoice() -> PENDING_PAYMENT -> mockPay() -> PAYMENT_PAID -> verify()
//
// Money is kwacha, Decimal(10,2) (D3). Numbers come from the shared counters (A2): INV- and RCP-.
const crypto = require('crypto');
const prisma = require('../../config/db');
const AppError = require('../../utils/AppError');
const { nextNumber } = require('../../utils/counters');
const { onStatusChange } = require('../notifications/onStatusChange');

const STALE = 'Someone else just updated this application. Reload the page and check it again.';

// What the API shows about a payment (amount as a string, like services.fee)
const toDto = (p) => ({
  id: p.id,
  amount: String(p.amount),
  status: p.status,
  method: p.method,
  invoiceNo: p.invoiceNo,
  receiptNo: p.receiptNo,
  providerReference: p.providerReference,
  paidAt: p.paidAt,
  verifiedAt: p.verifiedAt,
  ...(p.verifiedBy && { verifiedBy: { id: p.verifiedBy.id, name: p.verifiedBy.name } }),
});

// Changes an application's status and writes its history row (D7), inside the caller's transaction.
// The "where status: from" stops two requests changing the same application at once.
// TODO for Person 3: this belongs in the applications service as applyStatusChange(tx, ...) (agreed in #42);
// it's here so mock pay can save the payment and the status in ONE transaction.
async function moveStatus(tx, application, to, actorId, comment = null) {
  const { count } = await tx.application.updateMany({
    where: { id: application.id, status: application.status },
    data: { status: to },
  });
  if (count === 0) throw new AppError(409, STALE);
  await tx.applicationHistory.create({
    data: { applicationId: application.id, action: to, fromStatus: application.status, toStatus: to, actorId, comment },
  });
}

// Creates the invoice (a PENDING payment) for an application approved for payment.
// Called by the status hook at APPROVED_FOR_PAYMENT, inside a transaction (tx). Safe to call twice:
// if a pending invoice exists it is returned instead of making a second one.
exports.createInvoice = async (applicationId, tx = prisma) => {
  const existing = await tx.payment.findFirst({ where: { applicationId, status: 'PENDING' } });
  if (existing) return toDto(existing);

  const app = await tx.application.findUnique({ where: { id: applicationId }, select: { feeAmount: true } });
  if (!app) throw new AppError(404, 'Application not found');
  if (!(Number(app.feeAmount) > 0)) throw new AppError(409, 'This application has no fee to invoice');

  const payment = await tx.payment.create({
    data: {
      applicationId,
      invoiceNo: await nextNumber('INV', tx),
      amount: app.feeAmount, // D12: copied from the fee saved at submit
      status: 'PENDING',
    },
  });
  return toDto(payment);
};

// Mock payments are OPT-IN (security check G1): they only work when a developer has set
// ENABLE_MOCK_PAYMENTS=true, and never when NODE_ENV=production. A server that forgets a setting
// therefore has mock payments OFF, instead of accidentally accepting fake payments.
const mockPaymentsEnabled = () =>
  process.env.ENABLE_MOCK_PAYMENTS === 'true' && process.env.NODE_ENV !== 'production';

// POST /payments/:id/mock-pay. The citizen pays with the mock provider: no real money.
exports.mockPay = async ({ auth, id, method }) => {
  if (!mockPaymentsEnabled()) throw new AppError(404, 'Payment not found'); // looks like it doesn't exist
  if (method !== 'MOCK') throw new AppError(400, 'method must be MOCK');

  const paymentId = Number(id);
  if (!Number.isInteger(paymentId) || paymentId <= 0) throw new AppError(404, 'Payment not found');

  let app;
  const paid = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: { application: { select: { id: true, userId: true, status: true } } },
    });
    // Someone else's payment looks the same as a missing one (ids can't be probed)
    if (!payment || payment.application.userId !== auth.userId) throw new AppError(404, 'Payment not found');
    if (payment.status !== 'PENDING') throw new AppError(409, `This payment is already ${payment.status}`);
    app = payment.application;
    if (app.status !== 'PENDING_PAYMENT') throw new AppError(409, 'This application is not waiting for payment');

    // Only one request can turn PENDING into PAID (a double click pays once)
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, status: 'PENDING' },
      data: {
        status: 'PAID',
        method: 'MOCK',
        receiptNo: await nextNumber('RCP', tx),
        providerReference: `MOCK-${crypto.randomBytes(4).toString('hex')}`,
        paidAt: new Date(),
      },
    });
    if (count === 0) throw new AppError(409, 'This payment is already PAID');

    await moveStatus(tx, app, 'PAYMENT_PAID', auth.userId);
    return tx.payment.findUnique({ where: { id: paymentId } });
  });

  // After the save, without waiting: the receipt email (the hook never throws back)
  onStatusChange({ id: app.id }, 'PENDING_PAYMENT', 'PAYMENT_PAID', { id: auth.userId, role: auth.role }, null)
    .catch(() => {});

  return { ...toDto(paid), applicationStatus: 'PAYMENT_PAID' };
};

// PATCH /payments/:id/verify. The case officer confirms the money arrived (a check, not a status: D12).
exports.verify = async ({ auth, id }) => {
  const paymentId = Number(id);
  if (!Number.isInteger(paymentId) || paymentId <= 0) throw new AppError(404, 'Payment not found');

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { application: { select: { assignedOfficerId: true } } },
  });
  if (!payment) throw new AppError(404, 'Payment not found');
  if (auth.role !== 'ADMIN' && payment.application.assignedOfficerId !== auth.userId) {
    throw new AppError(403, 'Only the assigned case officer can verify this payment');
  }
  if (payment.status !== 'PAID') throw new AppError(409, 'This payment is not PAID yet');
  if (payment.verifiedAt) throw new AppError(409, 'This payment is already verified');

  // Only one officer can verify it (two clicks at once verify once)
  const { count } = await prisma.payment.updateMany({
    where: { id: paymentId, status: 'PAID', verifiedAt: null },
    data: { verifiedById: auth.userId, verifiedAt: new Date() },
  });
  if (count === 0) throw new AppError(409, 'This payment is already verified');

  const fresh = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { verifiedBy: { select: { id: true, name: true } } },
  });
  return toDto(fresh);
};

exports.moveStatus = moveStatus;
