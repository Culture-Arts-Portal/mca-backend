// src/modules/documents/grantReuse.js
// Security check G6 / D10: the Arts Grant reuses files from the citizen's approved artist registration
// (its form says which: requires.reuseDocuments, e.g. nrcCopy, photo, workSamples). Those files stay linked
// to the registration, so on their own only the registration's officer could open them. This lets the
// officer handling the grant open them too, and nothing more:
//
//   - only UPLOADs whose question is in the grant form's requires.reuseDocuments
//   - only from the citizen's APPROVED registration (requires.status, or PERMIT_ISSUED with a VALID, unexpired
//     certificate: D9 amended 2 Dec)
//   - only while the officer is assigned to that citizen's grant and the grant is still open
//
// Nothing here names the grant: any service whose form has `requires.reuseDocuments` works the same way.
// `db` is the Prisma client (or a transaction client in tests).

// A case the officer is still working on (not a draft, not decided for good)
const OPEN_STATUSES = [
  'SUBMITTED', 'UNDER_REVIEW', 'REVERTED', 'APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT', 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE',
];
// D9 (amended 2 Dec): a registration counts while it is approved for issuance, or once issued, only while
// its certificate is VALID (not revoked) and not past valid_to. Used in a Prisma `where` ...
const approvedRegistration = (requires, now) => ({
  OR: [
    { status: requires.status },
    { status: 'PERMIT_ISSUED', certificate: { status: 'VALID', validTo: { gt: now } } },
  ],
});
// ... and on an application already loaded with { status, certificate: { status, validTo } | null }
const isApprovedRegistration = (requires, app, now) =>
  app.status === requires.status
  || (app.status === 'PERMIT_ISSUED' && app.certificate?.status === 'VALID' && app.certificate.validTo > now);

// May this officer open `doc` because of a case of theirs that reuses it?
// doc: { userId, kind, fieldName, application: { status, service: { slug }, certificate } | null }
async function officerMayOpenReused(db, doc, auth, now = new Date()) {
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
      && isApprovedRegistration(requires, doc.application, now);
  });
}

// The registration files an application reuses, to show with its own documents.
// app: { userId, service: { formSchema } }. Returns [{ document, reusedFrom: '<registration referenceNo>' }].
async function reusedDocuments(db, app, now = new Date()) {
  const requires = app.service?.formSchema?.requires;
  if (!requires?.reuseDocuments?.length) return [];

  const registration = await db.application.findFirst({
    where: { userId: app.userId, service: { slug: requires.service }, ...approvedRegistration(requires, now) },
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

module.exports = { officerMayOpenReused, reusedDocuments, approvedRegistration, OPEN_STATUSES };   // approvedRegistration: also the D9 check at grant submission (applications.service.js)
