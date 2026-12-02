// Upload rules (src/modules/documents/checkFiles.js), decision A4. No database, no real files needed.
const { checkFiles, MAX_SIZE_MB_CAP, XLSX } = require('../src/modules/documents/checkFiles');

const MB = 1024 * 1024;
const XLSM = 'application/vnd.ms-excel.sheet.macroEnabled.12';

// Like the event permit's venuePermission field
const venuePermission = {
  name: 'venuePermission', label: 'Venue permission', type: 'file',
  accept: ['application/pdf', 'image/jpeg', 'image/png'], maxSizeMB: 2, maxFiles: 1,
};
// Like the artist registration's workSamples field
const workSamples = {
  name: 'workSamples', label: 'Work samples', type: 'file',
  accept: ['image/jpeg', 'image/png', 'application/pdf'], maxSizeMB: 2, maxFiles: 3,
};
// Like the arts grant's detailedBudget field: the only field that takes Excel
const detailedBudget = {
  name: 'detailedBudget', label: 'Detailed budget', type: 'file',
  accept: ['application/pdf', XLSX], maxSizeMB: 2, maxFiles: 1,
};

const file = (mime, sizeMB = 1, originalName = 'test-file') => ({ originalName, mime, size: Math.round(sizeMB * MB) });

// Expect checkFiles to throw a 400 with this message
const refuses = (field, files, message) =>
  expect(() => checkFiles(field, files)).toThrow(expect.objectContaining({ status: 400, message }));

test('A4: the cap is 2 MB', () => {
  expect(MAX_SIZE_MB_CAP).toBe(2);
});

test('a small PDF for venuePermission passes', () => {
  expect(() => checkFiles(venuePermission, [file('application/pdf')])).not.toThrow();
});

test('JPEG, PNG and PDF pass for workSamples, up to 3 files', () => {
  expect(() => checkFiles(workSamples, [file('image/jpeg'), file('image/png'), file('application/pdf')])).not.toThrow();
});

test('a type not in accept is refused with readable type names', () => {
  refuses(venuePermission, [file('video/mp4')], 'Venue permission must be a JPEG, PNG or PDF file');
});

test('unknown content (e.g. a renamed .exe, detected as null) is refused', () => {
  refuses(venuePermission, [file(null, 1, 'letter.pdf')], 'Venue permission must be a JPEG, PNG or PDF file');
});

test('a file over 2 MB is refused', () => {
  refuses(venuePermission, [file('application/pdf', 2.1)], 'Venue permission must be 2 MB or smaller');
});

test('the 2 MB cap wins over a schema that allows more', () => {
  refuses({ ...workSamples, maxSizeMB: 20 }, [file('image/png', 3)], 'Work samples must be 2 MB or smaller');
});

test('A4 wins over an older schema that still allows audio, video and any image', () => {
  const oldWorkSamples = { ...workSamples, accept: ['audio/*', 'image/*', 'video/*', 'application/pdf'] };

  refuses(oldWorkSamples, [file('audio/mpeg')], 'Work samples must be a JPEG, PNG or PDF file');
  refuses(oldWorkSamples, [file('video/mp4')], 'Work samples must be a JPEG, PNG or PDF file');
  refuses(oldWorkSamples, [file('image/webp')], 'Work samples must be a JPEG, PNG or PDF file');
  expect(() => checkFiles(oldWorkSamples, [file('image/png')])).not.toThrow();
});

test('the grant budget takes a real .xlsx', () => {
  expect(() => checkFiles(detailedBudget, [file(XLSX)])).not.toThrow();
  expect(() => checkFiles(detailedBudget, [file('application/pdf')])).not.toThrow();
});

test('the grant budget refuses .xlsm (macros), .xls (old format) and Word', () => {
  const message = 'Detailed budget must be a PDF or Excel (.xlsx) file';
  refuses(detailedBudget, [file(XLSM)], message);
  refuses(detailedBudget, [file('application/x-cfb')], message);
  refuses(detailedBudget, [file('application/vnd.openxmlformats-officedocument.wordprocessingml.document')], message);
});

test('Excel is refused on any other field, even if its schema lists it', () => {
  const workPlanWithExcel = { name: 'workPlan', label: 'Work plan', type: 'file', accept: ['application/pdf', XLSX], maxSizeMB: 2, maxFiles: 1 };
  refuses(workPlanWithExcel, [file(XLSX)], 'Work plan must be a PDF file');
});

test('more files than maxFiles are refused', () => {
  refuses(venuePermission, [file('application/pdf'), file('image/png')], 'Venue permission takes at most 1 file');
  refuses(workSamples, [file('image/png'), file('image/png'), file('image/png'), file('image/png')], 'Work samples takes at most 3 files');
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

test('a file field without accept, or with only forbidden types, refuses everything', () => {
  const message = 'Mystery has no allowed file types. Ask an admin to check the service.';
  refuses({ name: 'mystery', label: 'Mystery', type: 'file', maxFiles: 1 }, [file('application/pdf')], message);
  refuses({ name: 'mystery', label: 'Mystery', type: 'file', accept: ['audio/*'], maxFiles: 1 }, [file('audio/mpeg')], message);
});
