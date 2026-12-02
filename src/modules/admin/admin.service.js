// src/modules/admin/admin.service.js
// Numbers for the admin dashboard. groupBy lets PostgreSQL do the counting.
const prisma = require('../../config/db');

const STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'REVERTED', 'APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT', 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', 'PERMIT_ISSUED', 'REJECTED'];
const OPEN = ['SUBMITTED', 'UNDER_REVIEW'];
const SLA_DAYS = 7;   // an application open longer than this is "waiting too long"

exports.stats = async () => {
  const slaDate = new Date(Date.now() - SLA_DAYS * 24 * 60 * 60 * 1000);

  const [byStatusRows, byServiceRows, services, overdue, unassigned, payments, recent] = await Promise.all([
    prisma.application.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.application.groupBy({ by: ['serviceId', 'status'], _count: { _all: true } }),
    prisma.service.findMany({ select: { id: true, name: true, slug: true, isPublished: true }, orderBy: { name: 'asc' } }),
    prisma.application.count({ where: { status: { in: OPEN }, createdAt: { lt: slaDate } } }),
    prisma.application.count({ where: { status: { in: OPEN }, assignedOfficerId: null } }),
    prisma.payment.groupBy({ by: ['status'], _sum: { amount: true } }),
    prisma.applicationHistory.findMany({
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: {
        id: true, action: true, createdAt: true,
        actor: { select: { name: true, role: true } },
        application: { select: { referenceNo: true, service: { select: { name: true } } } },
      },
    }),
  ]);

  // Every status appears, even with 0, so the dashboard layout never jumps.
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const row of byStatusRows) byStatus[row.status] = row._count._all;

  const byService = services.map((svc) => {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const row of byServiceRows) if (row.serviceId === svc.id) counts[row.status] = row._count._all;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return { ...svc, total, open: counts.SUBMITTED + counts.UNDER_REVIEW, counts };
  });

  const fees = { PENDING: '0', PAID: '0' };
  for (const row of payments) fees[row.status] = String(row._sum.amount ?? 0);

  return {
    total: Object.values(byStatus).reduce((a, b) => a + b, 0),
    open: byStatus.SUBMITTED + byStatus.UNDER_REVIEW,
    overdue,
    unassigned,   // open cases waiting for an administrator to assign them
    slaDays: SLA_DAYS,
    byStatus,
    byService,
    fees,   // kwacha, as strings (database Decimals), like services.fee
    recentActivity: recent.map((h) => ({
      id: h.id, action: h.action, createdAt: h.createdAt,
      actor: h.actor,
      referenceNo: h.application.referenceNo,
      serviceName: h.application.service.name,
    })),
  };
};
