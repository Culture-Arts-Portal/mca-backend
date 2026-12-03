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
const downloadAccess = require('./downloadAccess');
const { officerMayOpenReused, reusedDocuments } = require('./grantReuse');

// Loaded on the first upload, not when the app starts: file-type (inside detectFileType) is an
// ES module that Jest can't load, and every route test starts the whole app. Loading it here
// keeps those tests working; tests/documents.test.js replaces it with a stand-in.
const detectFileType = (buffer) => require('./detectFileType')(buffer);

// File extension on disk, from the DETECTED type (never from the citizen's file name)
const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

// Uploads not attached to an application yet: at most this many per citizen (G2), kept 7 days (G3, D10)
const MAX_UNATTACHED = 30;
const UNATTACHED_DAYS = 7;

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

  // Security check G2: a citizen can't pile up files that are never used. Uploads not yet attached to
  // an application are capped (30 files x 2 MB = 60 MB at most per citizen); they're cleaned up after
  // 7 days anyway (G3, cleanupUnattached below).
  const waiting = await prisma.document.count({ where: { userId, kind: 'UPLOAD', applicationId: null } });
  if (waiting + checked.length > MAX_UNATTACHED) {
    throw new AppError(409, `You have ${waiting} files not yet part of an application (the limit is ${MAX_UNATTACHED}). Remove some, or submit your application first.`);
  }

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

// GET /documents/:id: checks who is asking (downloadAccess.js) and returns what the controller needs to
// send the file. Never returns the stored path to the client; only the controller uses it.
exports.getForDownload = async ({ auth, id }) => {
  const docId = Number(id);
  if (!Number.isInteger(docId) || docId <= 0) throw new AppError(404, 'Document not found');

  const doc = await prisma.document.findUnique({
    where: { id: docId },
    select: {
      userId: true, filePath: true, mimeType: true, originalName: true, kind: true, fieldName: true,
      application: {
        select: {
          assignedOfficerId: true, status: true, service: { select: { slug: true } },
          certificate: { select: { status: true, validTo: true } }, // G6 / D9: a revoked or expired registration isn't reused
        },
      },
    },
  });

  let access = downloadAccess(doc, auth);
  // G6: an officer not on this case may still open a registration file that their grant case reuses
  if (access === 403 && (await officerMayOpenReused(prisma, doc, auth))) access = 'allow';
  if (access === 404) throw new AppError(404, 'Document not found');
  if (access === 403) throw new AppError(403, 'Only the assigned case officer can open this file');

  let fullPath;
  try {
    fullPath = storage.resolve(doc.filePath); // refuses any path outside UPLOAD_DIR
  } catch {
    throw new AppError(404, 'Document not found');
  }
  return { fullPath, mimeType: doc.mimeType, originalName: doc.originalName };
};

// Security check G3 / D10: deletes uploads that were never attached to an application within 7 days,
// rows and files. Run it daily (npm run cleanup:uploads). Returns how many were removed.
// Only citizens' UPLOADs: generated documents always belong to an application.
exports.cleanupUnattached = async ({ olderThanDays = UNATTACHED_DAYS, now = new Date() } = {}) => {
  const cutoff = new Date(now.getTime() - olderThanDays * 24 * 60 * 60 * 1000);
  const old = await prisma.document.findMany({
    where: { kind: 'UPLOAD', applicationId: null, createdAt: { lt: cutoff } }, // uses the (application_id, created_at) index
    select: { id: true, filePath: true },
  });
  if (old.length === 0) return 0;

  // "applicationId: null" again: a file attached by a submit in the meantime is never deleted
  const { count } = await prisma.document.deleteMany({ where: { id: { in: old.map((d) => d.id) }, applicationId: null } });
  const stillThere = new Set(
    (await prisma.document.findMany({ where: { id: { in: old.map((d) => d.id) } }, select: { id: true } })).map((d) => d.id),
  );
  await Promise.all(old.filter((d) => !stillThere.has(d.id)).map((d) => storage.remove(d.filePath).catch(() => {})));
  return count;
};

// GET /applications/:referenceNo/documents: every document of one application (the citizen's uploads and
// the generated GS1, GS2, letters, invoice, receipt, GS3), oldest first. Same people as a download (A5):
// the owner, the assigned case officer and admins. A citizen asking about someone else's application gets
// the same 404 as for one that doesn't exist, so reference numbers can't be probed.
// A grant also lists the registration files it reuses (G6), after its own, each with `reusedFrom` set to
// the registration's reference; its own documents have `reusedFrom: null`.
exports.listForApplication = async ({ auth, referenceNo }) => {
  const app = await prisma.application.findUnique({
    where: { referenceNo: String(referenceNo) },
    select: { id: true, userId: true, assignedOfficerId: true, service: { select: { formSchema: true } } },
  });
  if (!app) throw new AppError(404, 'Application not found');

  const isOwner = app.userId === auth.userId;
  if (!isOwner && auth.role !== 'ADMIN') {
    if (auth.role !== 'OFFICER') throw new AppError(404, 'Application not found');
    if (app.assignedOfficerId !== auth.userId) throw new AppError(403, 'Only the assigned case officer can see these documents');
  }

  const docs = await prisma.document.findMany({
    where: { applicationId: app.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const reused = await reusedDocuments(prisma, app);
  return [
    ...docs.map((d) => ({ ...toDto(d), reusedFrom: null })),
    ...reused.map(({ document, reusedFrom }) => ({ ...toDto(document), reusedFrom })),
  ];
};

exports.MAX_UNATTACHED = MAX_UNATTACHED;
exports.findField = findField;
exports.cleanName = cleanName;
