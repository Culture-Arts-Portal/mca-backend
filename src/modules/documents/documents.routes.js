// src/modules/documents/documents.routes.js
// Maps URLs to controller functions. Mounted at /api/documents in src/routes/index.js. (Person 6)
const router = require('express').Router();
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const { readUpload } = require('./upload');
const controller = require('./documents.controller');

// Citizens upload before submitting; the ids go into formData (API.md, "How a file gets onto an application").
// requireAuth and requireRole run BEFORE readUpload, so nobody can make the server read a file without logging in.
router.post('/', requireAuth, requireRole('CITIZEN', 'Only citizens can upload application files'), readUpload, controller.upload);

// The owner removes a wrong upload, only while it isn't part of an application
router.delete('/:id', requireAuth, controller.remove);

module.exports = router;
