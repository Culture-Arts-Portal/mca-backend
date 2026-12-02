// src/modules/documents/detectFileType.js
// Works out a file's real type from its content, never from its name.
// Kept in its own file because file-type is an ES module: Node 24 loads it with require(),
// but Jest can't, so tests of the rules (checkFiles.js, xlsxCheck.js) never load this file.
//
// file-type 22.3.0 or later: earlier versions can loop forever on a malformed file
// (GHSA-5v7r-6r5c-r473), which on an upload server would freeze the backend.
const { fileTypeFromBuffer } = require('file-type');
const { isZip, spreadsheetKind } = require('./xlsxCheck');
const { XLSX } = require('./checkFiles');

const XLSM = 'application/vnd.ms-excel.sheet.macroEnabled.12';

// Returns the MIME type, e.g. 'application/pdf', or null when the content isn't recognised.
async function detectFileType(buffer) {
  // ZIP files (.xlsx, .xlsm, .docx, plain .zip...) are decided by our own check of the file list
  // inside (xlsxCheck.js), so only a real, macro-free workbook ever counts as Excel.
  if (isZip(buffer)) {
    const kind = spreadsheetKind(buffer);
    if (kind === 'xlsx') return XLSX;
    if (kind === 'xlsm') return XLSM; // a known type, but not allowed anywhere (macros)
    return 'application/zip';
  }
  // Everything else (JPEG, PNG, PDF; an old .xls is detected as "application/x-cfb" and refused).
  const result = await fileTypeFromBuffer(buffer);
  return result ? result.mime : null;
}

module.exports = detectFileType;
