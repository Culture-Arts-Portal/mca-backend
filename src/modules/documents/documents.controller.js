// src/modules/documents/documents.controller.js
// HTTP in, HTTP out. The rules are in documents.service.js.
const documentsService = require('./documents.service');
const { ok } = require('../../utils/respond');
const AppError = require('../../utils/AppError');

// POST /api/documents   (citizen, multipart/form-data: serviceSlug, fieldName, files)
exports.upload = async (req, res) => {
  const documents = await documentsService.upload({
    userId: req.auth.userId, // always from the token, never from the request body
    serviceSlug: req.body?.serviceSlug,
    fieldName: req.body?.fieldName,
    files: req.files,
  });
  ok(res, { documents }, documents.length === 1 ? 'File uploaded' : 'Files uploaded', 201);
};

// GET /api/documents/:id   (owner, assigned case officer, admin: A5)
// Sends the file itself, not JSON. Errors before this point are JSON as usual (error handler).
exports.download = async (req, res) => {
  const file = await documentsService.getForDownload({ auth: req.auth, id: req.params.id });
  await sendStoredFile(res, file, `document ${req.params.id}`);
};

// Sends a stored file as a download with safe headers. Shared with GET /api/certificates/:id/pdf.
async function sendStoredFile(res, { fullPath, mimeType, originalName }, logLabel) {
  // A safe download name: quotes and line breaks removed for the plain filename, and the full
  // name UTF-8 encoded in filename* (RFC 6266), so names like "Mwila's letter.pdf" still work.
  const plain = originalName.replace(/["\\\r\n]/g, '_');
  res.set({
    'Content-Type': mimeType,
    'Content-Disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(originalName)}`,
    'X-Content-Type-Options': 'nosniff', // the browser must not guess another type (e.g. run it as HTML)
    'Cache-Control': 'private, no-store', // personal documents are never kept in shared caches
  });

  await new Promise((resolve, reject) => {
    res.sendFile(fullPath, { dotfiles: 'deny' }, (err) => {
      if (!err) return resolve();
      if (res.headersSent) return resolve(); // the download had started; nothing more we can send
      // The row exists but the file is gone (e.g. deleted by hand): answer 404, log without personal data
      if (err.code === 'ENOENT') {
        console.error(`[documents] file missing for ${logLabel}`);
        res.removeHeader('Content-Disposition');
        return reject(new AppError(404, 'Document not found'));
      }
      return reject(err);
    });
  });
}
exports.sendStoredFile = sendStoredFile;

// DELETE /api/documents/:id   (the owner, while the file isn't part of an application)
exports.remove = async (req, res) => {
  await documentsService.remove({ userId: req.auth.userId, id: req.params.id });
  ok(res, null, 'File removed');
};
