// src/modules/certificates/certificates.service.js
// Week 7: the public verify check, revocation and the certificate PDF (API.md "Certificate endpoints").
const fs = require('fs/promises');
const prisma = require('../../config/db');
const AppError = require('../../utils/AppError');
const storage = require('../documents/storage');
const documentsService = require('../documents/documents.service');
const { certificateStatus, fingerprintMatches, looksLikeCode } = require('./certificateCheck');

const NOT_FOUND = 'No certificate matches this code';

// GET /verify/:code: public. Shows as little personal data as possible: the holder's name, never the
// NRC, email, phone, bank details or form answers.
exports.verify = async (code) => {
  if (!looksLikeCode(code)) throw new AppError(404, NOT_FOUND);

  const cert = await prisma.certificate.findUnique({
    where: { verificationCode: code },
    select: {
      certificateNo: true, issuedAt: true, validFrom: true, validTo: true, status: true,
      application: { select: { user: { select: { name: true } }, service: { select: { name: true } } } },
      document: { select: { filePath: true, signature: { select: { signerName: true, role: true, signedAt: true, sha256: true } } } },
    },
  });
  if (!cert) throw new AppError(404, NOT_FOUND);

  // Fingerprint check: hash the stored GS3 again and compare with the sha256 saved at signing
  let signature = null;
  const sig = cert.document?.signature;
  if (sig) {
    let matches = false;
    try {
      matches = fingerprintMatches(await fs.readFile(storage.resolve(cert.document.filePath)), sig.sha256);
    } catch {
      matches = false; // file missing or path refused: it can't be shown to match
    }
    signature = { signer: sig.signerName, role: sig.role, signedAt: sig.signedAt, sha256: sig.sha256, fingerprintMatches: matches };
  }

  return {
    certificateNo: cert.certificateNo,
    serviceName: cert.application.service.name,
    holderName: cert.application.user.name,
    issuedAt: cert.issuedAt,
    validFrom: cert.validFrom,
    validTo: cert.validTo,
    status: certificateStatus(cert),
    signature,
  };
};

// PATCH /certificates/:id/revoke: admin only (the route checks the role). It can't be undone.
exports.revoke = async ({ auth, id, reason }) => {
  const certId = Number(id);
  if (!Number.isInteger(certId) || certId <= 0) throw new AppError(404, 'Certificate not found');
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (!text) throw new AppError(400, 'A reason is required to revoke a certificate');
  if (text.length > 1000) throw new AppError(400, 'Keep the reason to 1000 characters or fewer');

  return prisma.$transaction(async (tx) => {
    const cert = await tx.certificate.findUnique({ where: { id: certId } });
    if (!cert) throw new AppError(404, 'Certificate not found');
    if (cert.status === 'REVOKED') throw new AppError(409, 'This certificate is already revoked');

    // Only one admin can revoke it (two clicks at once revoke once). The database CHECK makes sure
    // REVOKED always comes with revoked_at.
    const { count } = await tx.certificate.updateMany({
      where: { id: certId, status: 'VALID' },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedById: auth.userId, revokeReason: text },
    });
    if (count === 0) throw new AppError(409, 'This certificate is already revoked');

    // The audit trail: who revoked it, when and why (the application's own status doesn't change)
    await tx.applicationHistory.create({
      data: { applicationId: cert.applicationId, action: 'CERTIFICATE_REVOKED', actorId: auth.userId, comment: text },
    });

    const fresh = await tx.certificate.findUnique({ where: { id: certId } });
    return {
      id: fresh.id, certificateNo: fresh.certificateNo, status: fresh.status,
      revokedAt: fresh.revokedAt, revokeReason: fresh.revokeReason,
    };
  });
};

// GET /certificates/:id/pdf: the GS3 itself, with the same access rule as any document (A5).
exports.getPdf = async ({ auth, id }) => {
  const certId = Number(id);
  if (!Number.isInteger(certId) || certId <= 0) throw new AppError(404, 'Certificate not found');
  const cert = await prisma.certificate.findUnique({ where: { id: certId }, select: { documentId: true } });
  if (!cert) throw new AppError(404, 'Certificate not found');
  return documentsService.getForDownload({ auth, id: cert.documentId });
};
