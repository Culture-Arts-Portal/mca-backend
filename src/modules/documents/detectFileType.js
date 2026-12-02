// src/modules/documents/detectFileType.js
// Works out a file's real type from its first bytes ("magic bytes"), never from its name.
// Kept in its own file because file-type is an ES module: Node 24 loads it with require(),
// but Jest can't, so tests of the rules (checkFiles.js) never load this file.
//
// file-type 22.3.0 or later: earlier versions can loop forever on a malformed file
// (GHSA-5v7r-6r5c-r473), which on an upload server would freeze the backend.
//
// Anything that isn't JPEG, PNG or PDF (Excel, Word, ZIP, a renamed program...) comes back as its real
// type or null, and checkFiles.js refuses it (A4).
const { fileTypeFromBuffer } = require('file-type');

// Returns the MIME type, e.g. 'application/pdf', or null when the content isn't recognised.
async function detectFileType(buffer) {
  const result = await fileTypeFromBuffer(buffer);
  return result ? result.mime : null;
}

module.exports = detectFileType;
