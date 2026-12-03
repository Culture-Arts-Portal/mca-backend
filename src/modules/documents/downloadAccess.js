// src/modules/documents/downloadAccess.js
// Who may download a document (decision A5): its owner, the application's assigned case officer,
// and admins. Pure logic: no database, no req/res, so the rule is easy to read and to test
// (tests/downloadAccess.test.js).
//
//   doc   = { userId, application: { assignedOfficerId } | null }
//   auth  = { userId, role }   (from the token, set by requireAuth)
//
// Returns 'allow', or the HTTP status to answer with:
//   404  a citizen asking for someone else's file (looks the same as "doesn't exist", so ids can't be probed)
//   403  an officer who isn't the assigned case officer
// Arts Grant reuse (D10): a reused file stays linked to the artist registration, so this rule alone gives
// the grant's officer a 403. documents.service.js then asks grantReuse.js (G6), which needs the database:
// the officer assigned to the citizen's open grant may open the registration files the grant reuses.

function downloadAccess(doc, auth) {
  if (!doc || !auth) return 404;
  if (auth.role === 'ADMIN') return 'allow';
  if (doc.userId === auth.userId) return 'allow';
  if (auth.role === 'OFFICER') {
    const assigned = doc.application?.assignedOfficerId;
    return assigned != null && assigned === auth.userId ? 'allow' : 403;
  }
  return 404; // a citizen, and not the owner
}

module.exports = downloadAccess;
