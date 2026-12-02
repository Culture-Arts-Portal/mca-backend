// Upload rows made straight in the database, the way POST /documents saves them (no file on disk).
// For tests about submitting, not about uploading (that's tests/documents.test.js).
const crypto = require('crypto');
const prisma = require('../../src/config/db');

const PREFIX = 'jest-upload-';
const madeIds = [];   // Jest loads this file once per test file, so each suite removes only its own

// n uploads by this user for one file field; returns their ids
async function fakeUploads(userId, fieldName, n = 1) {
  const ids = [];
  for (let i = 0; i < n; i += 1) {
    const doc = await prisma.document.create({
      data: {
        userId, uploadedById: userId, fieldName, kind: 'UPLOAD',
        originalName: `${fieldName}.pdf`, mimeType: 'application/pdf', sizeBytes: 1024,
        filePath: `${PREFIX}${crypto.randomUUID()}.pdf`,
      },
    });
    ids.push(doc.id);
    madeIds.push(doc.id);
  }
  return ids;
}

// The file answers the artist registration requires (A4: NRC copy, photo, work samples).
// Read from the live form, so it works before and after the NRC question (infra #47, D15 amended):
// with that question it answers "one file" and uploads only the NRC copy.
async function artistFiles(userId) {
  const service = await prisma.service.findUnique({ where: { slug: 'artist-registration' }, select: { formSchema: true } });
  const fields = (service.formSchema.steps || []).flatMap((s) => s.fields);
  const nrcUpload = fields.find((f) => f.name === 'nrcUpload');
  const answers = nrcUpload ? { nrcUpload: nrcUpload.options[0].value } : {};
  for (const f of fields.filter((x) => x.type === 'file' && x.required)) {
    const shown = !f.showIf || answers[f.showIf.field] === f.showIf.equals;
    if (shown) answers[f.name] = await fakeUploads(userId, f.name);
  }
  return answers;
}

// Remove the fake uploads this test file made (not other files' ones: suites run at the same time)
const removeFakeUploads = () => prisma.document.deleteMany({ where: { id: { in: madeIds }, filePath: { startsWith: PREFIX } } });

module.exports = { fakeUploads, artistFiles, removeFakeUploads };
