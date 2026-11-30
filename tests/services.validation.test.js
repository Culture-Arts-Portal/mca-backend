// Service builder validation (src/modules/services/services.validation.js). No database needed.
const validateService = require('../src/modules/services/services.validation');
const eventSchema = require('../prisma/form-schemas/event-permit.json');
const artistSchema = require('../prisma/form-schemas/artist-registration.json');
const grantSchema = require('../prisma/form-schemas/arts-grant.json');

const copy = (o) => JSON.parse(JSON.stringify(o));
const good = (formSchema) => ({
  name: 'Event / Performance Permit', slug: 'event-permit', description: 'Hold a concert', fee: 500,
  isPublished: true, formSchema: copy(formSchema),
  workflowSteps: [{ name: 'Officer Review', roleRequired: 'OFFICER' }, { name: 'Permit Approval', roleRequired: 'ADMIN' }],
});
const message = (body) => { try { validateService(body); return null; } catch (e) { return `${e.status} ${e.message}`; } };

test('the three seeded services pass', () => {
  for (const schema of [eventSchema, artistSchema, grantSchema]) expect(message(good(schema))).toBeNull();
});

test('steps get stepOrder 1, 2, ... in the order sent', () => {
  expect(validateService(good(eventSchema)).steps.map((s) => s.stepOrder)).toEqual([1, 2]);
});

test('a published service with a null fee amount is refused (team rule: never K0)', () => {
  const body = good(eventSchema);
  const key = Object.keys(body.formSchema.feeRules.amounts)[1];
  body.formSchema.feeRules.amounts[key] = null;
  expect(message(body)).toMatch(/^400 The fee for ".+" has no amount/);
  body.isPublished = false;                    // a draft may still have gaps
  expect(message(body)).toBeNull();
});

test('bad slugs, duplicate field names and broken showIf are refused', () => {
  expect(message({ ...good(eventSchema), slug: 'Event Permit' })).toMatch(/^400 Slug/);

  const dup = good(eventSchema);
  dup.formSchema.steps[0].fields.push(copy(dup.formSchema.steps[0].fields[0]));
  expect(message(dup)).toMatch(/used twice/);

  const showIf = good(eventSchema);
  showIf.formSchema.steps[0].fields[0].showIf = { field: 'doesNotExist', equals: 'x' };
  expect(message(showIf)).toMatch(/isn't a field in this form/);
});

test('approval steps must have a valid role', () => {
  expect(message({ ...good(eventSchema), workflowSteps: [{ name: 'Review', roleRequired: 'CITIZEN' }] }))
    .toMatch(/role must be OFFICER or ADMIN/);
  expect(message({ ...good(eventSchema), workflowSteps: [] })).toMatch(/at least one approval step/);
});
