// Upload rules (src/modules/documents/checkFiles.js). No database, no real files needed.
const { checkFiles, MAX_SIZE_MB_CAP } = require('../src/modules/documents/checkFiles');

const MB = 1024 * 1024;

// Like the event permit's venuePermission field
const venuePermission = {
  name: 'venuePermission', label: 'Venue permission', type: 'file',
  accept: ['application/pdf', 'image/jpeg', 'image/png'], maxSizeMB: 5, maxFiles: 1,
};
// Like the artist registration's workSamples field
const workSamples = {
  name: 'workSamples', label: 'Work samples', type: 'file',
  accept: ['audio/*', 'image/*', 'video/*', 'application/pdf'], maxSizeMB: 20, maxFiles: 3,
};

const file = (mime, sizeMB = 1, originalName = 'test-file') => ({ originalName, mime, size: Math.round(sizeMB * MB) });

// Expect checkFiles to throw a 400 with this message
const refuses = (field, files, message) =>
  expect(() => checkFiles(field, files)).toThrow(expect.objectContaining({ status: 400, message }));

test('a small PDF for venuePermission passes', () => {
  expect(() => checkFiles(venuePermission, [file('application/pdf')])).not.toThrow();
});

test('audio, video and images pass for workSamples, up to 3 files', () => {
  expect(() => checkFiles(workSamples, [file('audio/mpeg'), file('video/mp4'), file('image/webp')])).not.toThrow();
});

test('a type not in accept is refused with readable type names', () => {
  refuses(venuePermission, [file('video/mp4')], 'Venue permission must be a PDF, JPEG or PNG file');
});

test('unknown content (e.g. a renamed .exe, detected as null) is refused', () => {
  refuses(venuePermission, [file(null, 1, 'letter.pdf')], 'Venue permission must be a PDF, JPEG or PNG file');
});

test("a file bigger than the field's maxSizeMB is refused", () => {
  refuses(venuePermission, [file('application/pdf', 5.5)], 'Venue permission must be 5 MB or smaller');
});

test('the safety cap wins over a schema that allows more', () => {
  const huge = { ...workSamples, maxSizeMB: 500 };
  refuses(huge, [file('video/mp4', MAX_SIZE_MB_CAP + 1)], `Work samples must be ${MAX_SIZE_MB_CAP} MB or smaller`);
});

test('more files than maxFiles are refused', () => {
  refuses(venuePermission, [file('application/pdf'), file('image/png')], 'Venue permission takes at most 1 file');
  refuses(workSamples, [file('audio/mpeg'), file('audio/mpeg'), file('audio/mpeg'), file('audio/mpeg')], 'Work samples takes at most 3 files');
});

test('no file at all is refused', () => {
  refuses(venuePermission, [], 'Choose a file to upload');
});

test('an empty file is refused', () => {
  refuses(venuePermission, [file('application/pdf', 0, 'blank.pdf')], 'blank.pdf is empty');
});

test('a field that is not a file field is refused', () => {
  refuses({ name: 'venueName', type: 'text' }, [file('application/pdf')], 'venueName is not a file field of this service');
});

test('a file field without accept refuses everything (safe default)', () => {
  const noAccept = { name: 'mystery', label: 'Mystery', type: 'file', maxFiles: 1 };
  refuses(noAccept, [file('application/pdf')], 'Mystery has no allowed file types. Ask an admin to check the service.');
});
