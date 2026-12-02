// src/modules/applications/attachFiles.js
// Step 3 of "How a file gets onto an application" (API.md, D10): on submit, every uploaded file the
// form points to must belong to this citizen, have been uploaded for THAT question, and not be part
// of another application. Then it is linked to the new application, so case officers see it.
// Runs inside the submit transaction: if anything is wrong, nothing is saved.
const AppError = require('../../utils/AppError');

module.exports = async function attachFiles(tx, { userId, applicationId, schema, answers }) {
  const fileFields = (schema.steps || []).flatMap((s) => s.fields).filter((f) => f.type === 'file');
  const wanted = fileFields.flatMap((field) => (answers[field.name] || []).map((id) => ({ id, field })));
  if (wanted.length === 0) return 0;

  const docs = await tx.document.findMany({
    where: { id: { in: wanted.map((w) => w.id) } },
    select: { id: true, userId: true, fieldName: true, applicationId: true, kind: true },
  });
  const byId = new Map(docs.map((d) => [d.id, d]));

  for (const { id, field } of wanted) {
    const doc = byId.get(id);
    // Someone else's file is treated like a missing one, so ids can't be used to probe other users' files.
    if (!doc || doc.userId !== userId || doc.kind !== 'UPLOAD') {
      throw new AppError(400, `${field.label}: a file wasn't found. Please upload it again.`);
    }
    if (doc.fieldName !== field.name) {
      throw new AppError(400, `${field.label}: a file was uploaded for a different question`);
    }
    if (doc.applicationId !== null) {
      throw new AppError(409, `${field.label}: a file is already part of another application`);
    }
  }

  // Link them. The "applicationId: null" check also stops two submits at once using the same file.
  const ids = wanted.map((w) => w.id);
  const { count } = await tx.document.updateMany({
    where: { id: { in: ids }, applicationId: null },
    data: { applicationId },
  });
  if (count !== ids.length) throw new AppError(409, 'A file is already part of another application. Please submit again.');
  return count;
};
