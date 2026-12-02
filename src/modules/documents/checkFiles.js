// src/modules/documents/checkFiles.js
// The upload rules for one file field. Pure logic: no database, no req/res, no file reading,
// so the rules are easy to read and to test (see tests/checkFiles.test.js).
//
// Each file arrives as { originalName, size, mime }, where `mime` is the type worked out from
// the file's CONTENT (detectFileType.js), never from its name or extension. null = unknown type.
//
// The field comes from the service's form_schema, e.g.
//   { "name": "venuePermission", "label": "Venue permission", "type": "file",
//     "accept": ["application/pdf", "image/jpeg", "image/png"], "maxSizeMB": 2, "maxFiles": 1 }
//
// Decision A4 (amended): at most 2 MB per file; JPEG, PNG and PDF, checked by content. Excel (.xlsx)
// only for the grant budget (detailedBudget), and only a real .xlsx: no .xls, no macros (.xlsm).
// The code enforces A4 even if a schema asks for more (bigger files, audio, Word...): a schema can
// only narrow these rules, never widen them. Audio and video samples are shared as links instead.
const AppError = require('../../utils/AppError');

const MAX_SIZE_MB_CAP = 2;
const MB = 1024 * 1024;

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// The only types an upload may have (A4), with plain-English names for the error messages.
const TYPE_NAMES = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'application/pdf': 'PDF',
  [XLSX]: 'Excel (.xlsx)',
};
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
// The only fields that may take an Excel file
const XLSX_FIELDS = ['detailedBudget'];

// The types this field really accepts: its `accept` list, limited to A4.
// "image/*" in an older schema becomes JPEG and PNG; "audio/*" or Word become nothing.
function allowedFor(field) {
  const accept = Array.isArray(field.accept) ? field.accept : [];
  const possible = XLSX_FIELDS.includes(field.name) ? [...ALLOWED_TYPES, XLSX] : ALLOWED_TYPES;
  return possible.filter((type) =>
    accept.some((a) => a === type || (a.endsWith('/*') && type.startsWith(a.slice(0, -1)))));
}

// "PDF, JPEG or PNG"
function describe(types) {
  const names = types.map((type) => TYPE_NAMES[type]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

// Throws an AppError(400) with the first problem found. Returns nothing when every file is fine.
function checkFiles(field, files) {
  if (!field || field.type !== 'file') {
    throw new AppError(400, `${field?.name ?? 'This field'} is not a file field of this service`);
  }
  const label = field.label || field.name;

  if (!Array.isArray(files) || files.length === 0) throw new AppError(400, 'Choose a file to upload');

  const maxFiles = field.maxFiles ?? 1;
  if (files.length > maxFiles) {
    throw new AppError(400, `${label} takes at most ${maxFiles} ${maxFiles === 1 ? 'file' : 'files'}`);
  }

  const maxSizeMB = Math.min(field.maxSizeMB ?? MAX_SIZE_MB_CAP, MAX_SIZE_MB_CAP);
  const allowed = allowedFor(field);

  for (const file of files) {
    if (!file.size) throw new AppError(400, `${file.originalName || 'The file'} is empty`);
    if (file.size > maxSizeMB * MB) throw new AppError(400, `${label} must be ${maxSizeMB} MB or smaller`);

    // No allowed type left (no accept list, or only types A4 forbids) = refuse everything.
    if (allowed.length === 0) throw new AppError(400, `${label} has no allowed file types. Ask an admin to check the service.`);

    // Unknown content (mime null, e.g. a renamed .exe or an SVG) never passes.
    if (!file.mime || !allowed.includes(file.mime)) {
      throw new AppError(400, `${label} must be a ${describe(allowed)} file`);
    }
  }
}

module.exports = { checkFiles, MAX_SIZE_MB_CAP, ALLOWED_TYPES, XLSX, XLSX_FIELDS };
