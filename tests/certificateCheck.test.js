// The verify checks (src/modules/certificates/certificateCheck.js). No database needed.
const crypto = require('crypto');
const { certificateStatus, fingerprintMatches, looksLikeCode } = require('../src/modules/certificates/certificateCheck');

const cert = { status: 'VALID', validFrom: '2026-12-01T00:00:00Z', validTo: '2027-12-01T00:00:00Z' };

test('status: VALID inside the validity period', () => {
  expect(certificateStatus(cert, new Date('2027-01-15T00:00:00Z'))).toBe('VALID');
});

test('status: NOT_YET_VALID before valid_from, EXPIRED after valid_to (never stored)', () => {
  expect(certificateStatus(cert, new Date('2026-11-30T23:59:00Z'))).toBe('NOT_YET_VALID');
  expect(certificateStatus(cert, new Date('2027-12-01T00:00:01Z'))).toBe('EXPIRED');
});

test('status: REVOKED wins over everything', () => {
  expect(certificateStatus({ ...cert, status: 'REVOKED' }, new Date('2027-01-15T00:00:00Z'))).toBe('REVOKED');
});

test('fingerprint: the same bytes match, one changed byte does not', () => {
  const pdf = Buffer.from('%PDF-1.7 signed GS3');
  const sha = crypto.createHash('sha256').update(pdf).digest('hex');
  expect(fingerprintMatches(pdf, sha)).toBe(true);

  const tampered = Buffer.from(pdf);
  tampered[tampered.length - 1] ^= 1;
  expect(fingerprintMatches(tampered, sha)).toBe(false);
});

test('fingerprint: no file or no hash never matches', () => {
  expect(fingerprintMatches(null, 'a'.repeat(64))).toBe(false);
  expect(fingerprintMatches(Buffer.from('x'), undefined)).toBe(false);
  expect(fingerprintMatches(Buffer.from('x'), 'short')).toBe(false);
});

test('only URL-safe codes of a sensible length are looked up', () => {
  expect(looksLikeCode(crypto.randomBytes(16).toString('base64url'))).toBe(true);
  expect(looksLikeCode('abc')).toBe(false);
  expect(looksLikeCode("x' OR '1'='1")).toBe(false);
  expect(looksLikeCode('a'.repeat(200))).toBe(false);
});
