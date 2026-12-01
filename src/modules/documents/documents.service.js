// src/modules/documents/documents.service.js
// Uploading and removing a citizen's files (API.md: POST /documents, DELETE /documents/:id).
// No req/res here: only data and decisions. The controller handles HTTP.
//
// Upload, step by step:
//   1. the service and its file field must exist (the field's rules come from its form_schema)
//   2. each file's real type is worked out from its CONTENT (detectFileType.js)
//   3. checkFiles.js applies the rules (A4: type, 2 MB, maxFiles); the first problem is a 400
//   4. files are saved under random names (storage.js), then the rows are written in one transaction;
//      if writing the rows fails, the saved files are deleted again, so nothing is left half-done
// A new document has no application yet: POST /applications links it on submit (D10).
const path = require('path');
const prisma = require('../../config/db');
const AppError = require('../../utils/AppError');
const { checkFiles } = require('./checkFiles');
const storage = require('./storage');

// Loaded on the first upload, not when the app starts: file-type (inside detectFileType) is an
// ES module that Jest can't load, and every route test starts the whole app. Loading it here
// keeps those tests working; tests/documents.test.js replaces it with a stand-in.
const detectFileType = (buffer) => require('./detectFileType')(buffer);

// File extension on disk, from the DETECTED type (never from the citizen's file name)
const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

// What the API shows about a document. Never file_path: files are only reached through the API (A5).
const toDto = (d) => ({
  id: d.id,
  kind: d.kind,
  fieldName: d.fieldName,
  originalName: d.originalName,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  uploadedAt: d.createdAt,
});

// The file field called `fieldName` in a service's form, or undefined
function findField(formSchema, fieldName) {
  for (const step of formSchema?.steps || []) {
    const field = (step.fields || []).find((f) => f.name === fieldName);
    if (field) return field;
  }
  return undefined;
}

// The citizen's file name, kept only to show it back: no folders, no control characters, 255 max.
function cleanName(name) {
  const base = path.basename(String(name || 'file').replace(/\\/g, '/'));
  return base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || 'file';
}

exports.upload = async ({ userId, serviceSlug, fieldName, files }) => {
  if (!serviceSlug) throw new AppError(400, 'serviceSlug is required');
  if (!fieldName) throw new AppError(400, 'fieldName is required');

  const service = await prisma.service.findUnique({ where: { slug: String(serviceSlug) } });
  if (!service || !service.isPublished) throw new AppError(404, 'Service not found');

  const field = findField(service.formSchema, String(fieldName));
  if (!field || field.type !== 'file') {
    throw new AppError(400, `${fieldName} is not a file field of this service`);
  }

  // Real type of each file, from its content
  const checked = await Promise.all((files || []).map(async (f) => ({
    buffer: f.buffer,
    originalName: cleanName(f.originalname),
    size: f.size,
    mime: await detectFileType(f.buffer),
  })));
  checkFiles(field, checked); // throws 400 with the first problem

  // Save the files, then their rows in one transaction; undo the files if the rows fail
  const saved = [];
  try {
    for (const f of checked) {
      saved.push({ ...f, filePath: await storage.save(f.buffer, { ext: EXTENSIONS[f.mime] }) });
    }
    const rows = await prisma.$transaction(saved.map((f) => prisma.document.create({
      data: {
        userId,
        uploadedById: userId,
        kind: 'UPLOAD',
        fieldName: field.name,
        originalName: f.originalName,
        mimeType: f.mime,
        sizeBytes: f.size,
        filePath: f.filePath,
      },
    })));
    return rows.map(toDto);
  } catch (err) {
    await Promise.all(saved.map((f) => storage.remove(f.filePath).catch(() => {})));
    throw err;
  }
};

exports.remove = async ({ userId, id }) => {
  const docId = Number(id);
  if (!Number.isInteger(docId) || docId <= 0) throw new AppError(404, 'Document not found');

  const doc = await prisma.document.findUnique({ where: { id: docId } });
  // Someone else's file, or a generated document: 404, so ids can't be used to probe what exists
  if (!doc || doc.userId !== userId || doc.kind !== 'UPLOAD') throw new AppError(404, 'Document not found');
  if (doc.applicationId !== null) throw new AppError(409, "This file is part of an application and can't be removed");

  // Only delete if it is still unattached at this moment (a submit could link it in between)
  const { count } = await prisma.document.deleteMany({ where: { id: docId, applicationId: null } });
  if (count === 0) throw new AppError(409, "This file is part of an application and can't be removed");

  await storage.remove(doc.filePath).catch(() => {}); // the row is gone; a leftover file is harmless
};

exports.findField = findField;
exports.cleanName = cleanName;
