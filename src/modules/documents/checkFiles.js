// src/modules/documents/checkFiles.js
// The upload rules for one file field. Pure logic: no database, no req/res, no file reading,
// so the rules are easy to read and to test (see tests/checkFiles.test.js).
//
// Each file arrives as { originalName, size, mime }, where `mime` is the type worked out from
// the file's CONTENT (detectFileType.js), never from its name or extension. null = unknown type.
//
// The field comes from the service's form_schema, e.g.
//   { "name": "venuePermission", "label": "Venue permission", "type": "file",
//     "accept": ["application/pdf", "image/jpeg", "image/png"], "maxSizeMB": 5, "maxFiles": 1 }
const AppError = require('../../utils/AppError');

// Whatever a schema says, no single file may be bigger than this (a safety net for the server's disk).
const MAX_SIZE_MB_CAP = 20;
const MB = 1024 * 1024;

// Plain-English names for the error messages, e.g. "must be a PDF, JPEG or PNG file".
const TYPE_NAMES = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/*': 'image',
  'audio/*': 'audio',
  'video/*': 'video',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word (.docx)',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel (.xlsx)',
};

// "PDF, JPEG or PNG"
function describe(accept) {
  const names = accept.map((type) => TYPE_NAMES[type] || type);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

// Does a detected type match one entry of `accept`? "audio/*" matches any "audio/..." type.
function matches(mime, acceptType) {
  if (acceptType.endsWith('/*')) return mime.startsWith(acceptType.slice(0, -1));
  return mime === acceptType;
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
  const accept = Array.isArray(field.accept) && field.accept.length > 0 ? field.accept : null;

  for (const file of files) {
    if (!file.size) throw new AppError(400, `${file.originalName || 'The file'} is empty`);
    if (file.size > maxSizeMB * MB) throw new AppError(400, `${label} must be ${maxSizeMB} MB or smaller`);

    // No accept list in the schema = refuse everything rather than allow anything.
    if (!accept) throw new AppError(400, `${label} has no allowed file types. Ask an admin to check the service.`);

    // Unknown content (mime null, e.g. a renamed .exe or an SVG) never passes.
    if (!file.mime || !accept.some((type) => matches(file.mime, type))) {
      throw new AppError(400, `${label} must be a ${describe(accept)} file`);
    }
  }
}

module.exports = { checkFiles, MAX_SIZE_MB_CAP };
