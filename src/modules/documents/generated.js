// src/modules/documents/generated.js
// Saving and signing the PDFs the system generates (GS1, GS2, letters, invoice, receipt, GS3).
//
//   saveGenerated(db, ...)  writes the PDF under a random name in storage/generated and adds a documents
//                           row (D10 kind, owned by the applicant, linked to the application)
//   sign(db, ...)           adds the signatures row (A1): signer, role, reason, location, signed_at and
//                           the SHA-256 of the EXACT bytes that were saved, which /verify checks later
//
// `db` is the Prisma client or a transaction client, so tests can roll everything back
// (signatures are append-only and can never be deleted afterwards).
const crypto = require('crypto');
const storage = require('./storage');
const { ministryLocation } = require('./pdf/signatureBlock');

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

async function saveGenerated(db, { application, kind, fileName, buffer }) {
  const filePath = await storage.save(buffer, { ext: 'pdf', folder: 'generated' });
  try {
    return await db.document.create({
      data: {
        userId: application.userId, // the applicant owns their documents (downloads: owner, assigned officer, admins)
        applicationId: application.id,
        kind,
        originalName: fileName,
        mimeType: 'application/pdf',
        sizeBytes: buffer.length,
        filePath,
      },
    });
  } catch (err) {
    await storage.remove(filePath).catch(() => {}); // no orphan file if the row can't be written
    throw err;
  }
}

// signer: { id, name, role } (the name and role are kept as they are now: A1 snapshots)
// kind: 'APPLICANT_DECLARATION' (the citizen's GS1) or 'OFFICIAL' (an admin's letter or GS3)
async function sign(db, { application, document, buffer, signer, kind, reason, signedAt, typedName = null }) {
  return db.signature.create({
    data: {
      kind,
      signerId: signer.id,
      signerName: signer.name || '—',
      role: signer.role,
      typedName,
      applicationId: application.id,
      documentId: document.id,
      reason,
      location: ministryLocation(),
      signedAt,
      sha256: sha256(buffer),
    },
  });
}

module.exports = { saveGenerated, sign, sha256 };
