// src/modules/documents/grantReuse.js
// Security check G6 / D10: the Arts Grant reuses files from the citizen's approved artist registration
// (its form says which: requires.reuseDocuments, e.g. nrcCopy, photo, workSamples). Those files stay linked
// to the registration, so on their own only the registration's officer could open them. This lets the
// officer handling the grant open them too, and nothing more:
//
//   - only UPLOADs whose question is in the grant form's requires.reuseDocuments
//   - only from the citizen's APPROVED registration (requires.status or PERMIT_ISSUED)
//   - only while the officer is assigned to that citizen's grant and the grant is still open
//
// Nothing here names the grant: any service whose form has `requires.reuseDocuments` works the same way.
// `db` is the Prisma client (or a transaction client in tests).

// A case the officer is still working on (not a draft, not decided for good)
const OPEN_STATUSES = [
  'SUBMITTED', 'UNDER_REVIEW', 'REVERTED', 'APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT', 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE',
];
const approvedStatuses = (requires) => [requires.status, 'PERMIT_ISSUED'];

// May this officer open `doc` because of a case of theirs that reuses it?
// doc: { userId, kind, fieldName, application: { status, service: { slug } } | null }
async function officerMayOpenReused(db, doc, auth) {
  if (!doc || auth?.role !== 'OFFICER' || doc.kind !== 'UPLOAD' || !doc.application?.service) return false;

  const cases = await db.application.findMany({
    where: { userId: doc.userId, assignedOfficerId: auth.userId, status: { in: OPEN_STATUSES } },
    select: { service: { select: { formSchema: true } } },
  });
  return cases.some(({ service }) => {
    const requires = service?.formSchema?.requires;
    return Boolean(requires)
      && requires.service === doc.application.service.slug
      && (requires.reuseDocuments || []).includes(doc.fieldName)
      && approvedStatuses(requires).includes(doc.application.status);
  });
}

// The registration files an application reuses, to show with its own documents.
// app: { userId, service: { formSchema } }. Returns [{ document, reusedFrom: '<registration referenceNo>' }].
async function reusedDocuments(db, app) {
  const requires = app.service?.formSchema?.requires;
  if (!requires?.reuseDocuments?.length) return [];

  const registration = await db.application.findFirst({
    where: { userId: app.userId, status: { in: approvedStatuses(requires) }, service: { slug: requires.service } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      referenceNo: true,
      documents: {
        where: { kind: 'UPLOAD', fieldName: { in: requires.reuseDocuments } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!registration) return [];
  return registration.documents.map((document) => ({ document, reusedFrom: registration.referenceNo }));
}

module.exports = { officerMayOpenReused, reusedDocuments, OPEN_STATUSES };
