// minAge on a date of birth (form-schemas/README.md). No database needed.
const validateFormData = require('../src/modules/applications/validateFormData');

const schema = {
  version: 1,
  steps: [{
    id: 'about',
    title: 'About you',
    fields: [{ name: 'dateOfBirth', type: 'date', label: 'Date of birth', required: true, validation: { max: 'today', minAge: 16 } }],
  }],
};

// The date `years` years before today, as "YYYY-MM-DD"
const yearsAgo = (years) => {
  const t = new Date().toISOString().slice(0, 10);
  return `${Number(t.slice(0, 4)) - years}${t.slice(4)}`;
};

test('16 or older is accepted, including the 16th birthday itself', () => {
  expect(validateFormData(schema, { dateOfBirth: '1995-04-12' }).errors).toEqual([]);
  expect(validateFormData(schema, { dateOfBirth: yearsAgo(16) }).errors).toEqual([]);
});

test('younger than 16 is refused', () => {
  expect(validateFormData(schema, { dateOfBirth: yearsAgo(15) }).errors).toEqual(['You must be at least 16 years old to apply']);
  expect(validateFormData(schema, { dateOfBirth: yearsAgo(1) }).errors).toEqual(['You must be at least 16 years old to apply']);
});
