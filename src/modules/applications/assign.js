// src/modules/applications/assign.js
// D6: at submit, a new application goes to the next case officer "in turn" (round robin).
// The officers take turns by id: after the officer who got the last application comes the next id,
// and after the highest id we start again at the lowest.
// Returns the officer's id, or null when there are no officers (the application then waits unassigned).

async function nextOfficerInTurn(tx) {
  // deletedAt: null - a deleted officer never gets new applications.
  const officers = await tx.user.findMany({ where: { role: 'OFFICER', deletedAt: null }, orderBy: { id: 'asc' }, select: { id: true } });
  if (officers.length === 0) return null;

  // Who got the most recently submitted application that has an officer?
  const last = await tx.application.findFirst({
    where: { assignedOfficerId: { not: null }, submittedAt: { not: null } },
    orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    select: { assignedOfficerId: true },
  });

  const next = last && officers.find((o) => o.id > last.assignedOfficerId);
  return (next || officers[0]).id;
}

module.exports = { nextOfficerInTurn };
