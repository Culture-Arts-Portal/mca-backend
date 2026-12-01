// src/modules/documents/documents.controller.js
// HTTP in, HTTP out. The rules are in documents.service.js.
const documentsService = require('./documents.service');
const { ok } = require('../../utils/respond');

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

// DELETE /api/documents/:id   (the owner, while the file isn't part of an application)
exports.remove = async (req, res) => {
  await documentsService.remove({ userId: req.auth.userId, id: req.params.id });
  ok(res, null, 'File removed');
};
