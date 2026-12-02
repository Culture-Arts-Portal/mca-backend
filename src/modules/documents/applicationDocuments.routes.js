// src/modules/documents/applicationDocuments.routes.js
// GET /api/applications/:referenceNo/documents (Person 6). The URL sits under /applications, but the code
// stays in the documents module: src/routes/index.js mounts this small router at /applications AFTER
// Person 3's applications router. Their routes ('/:referenceNo', '/:id/history', ...) never match
// '/<ref>/documents', so the request reaches this one, and their files aren't touched.
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');
const documentsService = require('./documents.service');
const { ok } = require('../../utils/respond');

router.get('/:referenceNo/documents', requireAuth, async (req, res) => {
  const documents = await documentsService.listForApplication({ auth: req.auth, referenceNo: req.params.referenceNo });
  ok(res, { documents }, 'Documents retrieved');
});

module.exports = router;
