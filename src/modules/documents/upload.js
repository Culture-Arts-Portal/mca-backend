// src/modules/documents/upload.js
// Reads the files of a multipart/form-data upload (multer) into memory, with hard limits,
// so their CONTENT can be checked before anything is written to disk.
// The field's own rules (type, size, count) are checked afterwards by checkFiles.js.
const multer = require('multer');
const AppError = require('../../utils/AppError');
const { MAX_SIZE_MB_CAP } = require('./checkFiles');

// Hard limits for any upload, whatever the form says. They protect the server's memory:
// 2 MB = the cap of decision A4 (the same number checkFiles.js uses, so they can't drift apart);
// 10 files = the biggest maxFiles in our form schemas (event permit: workPermits).
const MAX_FILE_MB = MAX_SIZE_MB_CAP;
const MAX_FILES = 10;

const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_MB * 1024 * 1024,
    files: MAX_FILES,
    fields: 10,        // serviceSlug, fieldName, and a little room
    fieldSize: 1024,   // a text field longer than 1 KB isn't a slug or a field name
  },
}).array('files', MAX_FILES);

// multer's own error codes, in words a citizen understands
const MESSAGES = {
  LIMIT_FILE_SIZE: `Each file must be ${MAX_FILE_MB} MB or smaller`,
  LIMIT_FILE_COUNT: `Send at most ${MAX_FILES} files at once`,
  LIMIT_UNEXPECTED_FILE: 'Send the files in a form field called "files"',
  LIMIT_FIELD_VALUE: 'A form field is too long',
  LIMIT_FIELD_COUNT: 'Too many form fields',
};

// Express middleware: req.files = [{ originalname, size, buffer, ... }], req.body = the text fields.
// A broken or too-big upload becomes a 400 in the usual { success, data, message } shape.
function readUpload(req, res, next) {
  multerUpload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      return next(new AppError(400, MESSAGES[err.code] || 'The upload could not be read'));
    }
    if (/multipart|boundary/i.test(err.message || '')) {
      return next(new AppError(400, 'Send the upload as multipart/form-data'));
    }
    return next(err);
  });
}

module.exports = { readUpload, MAX_FILE_MB, MAX_FILES };
