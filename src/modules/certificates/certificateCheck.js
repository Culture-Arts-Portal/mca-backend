// src/modules/certificates/certificateCheck.js
// The two checks behind GET /api/verify/:code, as pure functions (tests/certificateCheck.test.js).

const crypto = require('crypto');

// VALID, REVOKED, EXPIRED or NOT_YET_VALID. EXPIRED and NOT_YET_VALID are never stored (D13):
// they are worked out from valid_from / valid_to at the moment someone checks.
function certificateStatus(cert, now = new Date()) {
  if (cert.status === 'REVOKED') return 'REVOKED';
  if (now < new Date(cert.validFrom)) return 'NOT_YET_VALID';
  if (now > new Date(cert.validTo)) return 'EXPIRED';
  return 'VALID';
}

// Does the stored PDF still have the fingerprint saved when it was signed (A1)?
// false means the file changed after signing, or is missing.
function fingerprintMatches(fileBuffer, savedSha256) {
  if (!Buffer.isBuffer(fileBuffer) || typeof savedSha256 !== 'string') return false;
  const actual = crypto.createHash('sha256').update(fileBuffer).digest('hex');
  // Same length always (64 hex), so a constant-time comparison is safe and avoids timing leaks
  return actual.length === savedSha256.length && crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(savedSha256));
}

// A verification code looks like 22 URL-safe characters (crypto.randomBytes(16) as base64url).
// Anything else is refused before touching the database.
const looksLikeCode = (code) => typeof code === 'string' && /^[A-Za-z0-9_-]{16,32}$/.test(code);

module.exports = { certificateStatus, fingerprintMatches, looksLikeCode };
