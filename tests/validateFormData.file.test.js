// File fields in validateFormData (src/modules/applications/validateFormData.js). No database needed:
// this is only the shape of the answer; ownership is checked at submit (applications.submit.test.js).
const validateFormData = require('../src/modules/applications/validateFormData');

// Like Person 6's NRC question: one file with both sides, or a photo of each side (showIf).
const schema = {
  version: 1,
  steps: [{
    id: 'id',
    title: 'Identity',
    fields: [
      { name: 'nrcUpload', type: 'choice', label: 'How will you upload your NRC?', required: true,
        options: [{ value: 'oneFile', label: 'One file with both sides' }, { value: 'twoPhotos', label: 'A photo of each side' }] },
      { name: 'nrcCopy', type: 'file', label: 'NRC (both sides)', required: true, maxFiles: 1, showIf: { field: 'nrcUpload', equals: 'oneFile' } },
      { name: 'nrcFront', type: 'file', label: 'NRC front', required: true, maxFiles: 1, showIf: { field: 'nrcUpload', equals: 'twoPhotos' } },
      { name: 'nrcBack', type: 'file', label: 'NRC back', required: true, maxFiles: 1, showIf: { field: 'nrcUpload', equals: 'twoPhotos' } },
      { name: 'workSamples', type: 'file', label: 'Work samples', required: false, maxFiles: 3 },
    ],
  }],
};

test('only the chosen NRC boxes are required', () => {
  expect(validateFormData(schema, { nrcUpload: 'oneFile', nrcCopy: [5] }).errors).toEqual([]);
  expect(validateFormData(schema, { nrcUpload: 'twoPhotos', nrcFront: [6], nrcBack: [7] }).errors).toEqual([]);
  expect(validateFormData(schema, { nrcUpload: 'oneFile' }).errors).toEqual(['NRC (both sides) is required']);
  expect(validateFormData(schema, { nrcUpload: 'twoPhotos', nrcFront: [6] }).errors).toEqual(['NRC back is required']);
});

test('a hidden box\'s files are dropped, not kept', () => {
  const { errors, clean } = validateFormData(schema, { nrcUpload: 'oneFile', nrcCopy: [5], nrcFront: [6] });
  expect(errors).toEqual([]);
  expect(clean).toEqual({ nrcUpload: 'oneFile', nrcCopy: [5] });
});

test('one id on its own is kept as a list', () => {
  expect(validateFormData(schema, { nrcUpload: 'oneFile', nrcCopy: 5 }).clean.nrcCopy).toEqual([5]);
});

test('answers that are not lists of ids, repeats and too many files are refused', () => {
  const err = (workSamples) => validateFormData(schema, { nrcUpload: 'oneFile', nrcCopy: [5], workSamples }).errors[0];
  expect(err(['abc'])).toBe('Work samples must be a list of uploaded file ids');
  expect(err([1.5])).toBe('Work samples must be a list of uploaded file ids');
  expect(err([0])).toBe('Work samples must be a list of uploaded file ids');
  expect(err([8, 8])).toBe('Work samples lists the same file twice');
  expect(err([8, 9, 10, 11])).toBe('Work samples can have at most 3 files');
  expect(err([8, 9, 10])).toBeUndefined();
});
