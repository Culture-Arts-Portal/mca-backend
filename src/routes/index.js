// The one list of every API route. app.js mounts this whole file at /api,
// so the paths here leave out "/api": '/health' answers GET /api/health.
// Each module adds ONE line here instead of editing app.js.
const router = require('express').Router();
const { ok } = require('../utils/respond');

router.get('/health', (req, res) => ok(res, { status: 'ok', service: 'mca-backend' }));

router.use('/services', require('../modules/services/services.routes'));   // Person 3
router.use('/auth', require('../modules/auth/auth.routes'));     // Person 2

router.use('/applications', require('../modules/applications/applications.routes'));   // Person 3 (+ Person 5: back office)
router.use('/admin', require('../modules/admin/admin.routes'));   // Person 5: admin dashboard and service builder
router.use('/documents', require('../modules/documents/documents.routes'));   // Person 6: uploads
router.use('/payments', require('../modules/payments/payments.routes'));   // Person 6: mock pay, payment check
const { verifyRouter, certificatesRouter } = require('../modules/certificates/certificates.routes');
router.use('/verify', verifyRouter);   // Person 6: public certificate check (QR code), rate-limited
router.use('/certificates', certificatesRouter);   // Person 6: revoke, GS3 PDF
router.use('/applications', require('../modules/documents/applicationDocuments.routes'));   // Person 6: an application's documents (after Person 3's router)

module.exports = router;
