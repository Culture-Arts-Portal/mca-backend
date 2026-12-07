// src/modules/services/services.validation.js
// Checks a service sent by the admin service builder (POST /services, PUT /services/:id).
// The rules for formSchema come from mca-infra-docs/form-schemas/README.md (form_schema v1).
// Throws AppError(400) with the FIRST problem found, like the other modules.
const AppError = require('../../utils/AppError');

const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'time', 'email', 'tel', 'url',
  'select', 'choice', 'checkbox', 'file', 'repeater'];
const STEP_ROLES = ['OFFICER', 'ADMIN'];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;          // event-permit, arts-grant
const FIELD_NAME = /^[a-z][a-zA-Z0-9]*$/;          // camelCase: stageName, nrcCopy

const fail = (message) => { throw new AppError(400, message); };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

// One field (also used for the fields inside a repeater row).
function checkField(field, where, names) {
  if (!isObject(field)) fail(`${where}: each field must be an object`);
  const label = text(field.label);
  if (!label) fail(`${where}: every field needs a label`);
  const at = `${where}, "${label}"`;

  if (!FIELD_NAME.test(field.name ?? '')) fail(`${at}: name must be camelCase letters and numbers, e.g. stageName`);
  if (names.has(field.name)) fail(`${at}: the name "${field.name}" is used twice`);
  names.add(field.name);

  if (!FIELD_TYPES.includes(field.type)) fail(`${at}: type must be one of ${FIELD_TYPES.join(', ')}`);
  if (typeof field.required !== 'boolean') fail(`${at}: required must be true or false`);

  if (field.type === 'select' || field.type === 'choice') {
    if (!Array.isArray(field.options) || field.options.length === 0) fail(`${at}: add at least one option`);
    const values = new Set();
    for (const option of field.options) {
      if (!isObject(option) || !text(String(option.value ?? '')) || !text(option.label)) {
        fail(`${at}: every option needs a value and a label`);
      }
      if (values.has(option.value)) fail(`${at}: the option value "${option.value}" is used twice`);
      values.add(option.value);
    }
  }

  if (field.type === 'repeater') {
    if (!Array.isArray(field.fields) || field.fields.length === 0) fail(`${at}: a repeater needs its own fields`);
    const rowNames = new Set();
    field.fields.forEach((sub) => checkField(sub, `${at} (row)`, rowNames));
  }

  if (field.showIf !== undefined && (!isObject(field.showIf) || !text(field.showIf.field))) {
    fail(`${at}: showIf needs { "field": ..., "equals": ... }`);
  }
}

function checkFormSchema(schema, isPublished) {
  if (!isObject(schema)) fail('formSchema must be an object');
  if (!Number.isInteger(schema.version) || schema.version < 1) fail('formSchema.version must be a whole number, 1 or more');
  if (!Array.isArray(schema.steps) || schema.steps.length === 0) fail('The form needs at least one step');
  if (schema.declaration !== undefined && typeof schema.declaration !== 'string') fail('declaration must be text');

  const names = new Set();
  const fieldsByName = {};
  const stepIds = new Set();

  schema.steps.forEach((step, i) => {
    const where = `Step ${i + 1}`;
    if (!isObject(step)) fail(`${where} must be an object`);
    if (!text(step.id)) fail(`${where}: needs an id`);
    if (stepIds.has(step.id)) fail(`${where}: the id "${step.id}" is used twice`);
    stepIds.add(step.id);
    if (!text(step.title)) fail(`${where}: needs a title`);
    if (!Array.isArray(step.fields) || step.fields.length === 0) fail(`${where} ("${step.title}"): add at least one field`);
    step.fields.forEach((field) => {
      checkField(field, `${where} ("${step.title}")`, names);
      fieldsByName[field.name] = field;
    });
  });

  // showIf must point at a real field.
  for (const field of Object.values(fieldsByName)) {
    if (field.showIf && !fieldsByName[field.showIf.field]) {
      fail(`"${field.label}": showIf points at "${field.showIf.field}", which isn't a field in this form`);
    }
  }

  // feeRules: the fee depends on one answer (e.g. expected attendance).
  if (schema.feeRules !== undefined) {
    const rules = schema.feeRules;
    if (!isObject(rules) || !isObject(rules.amounts)) fail('feeRules needs a field and an amounts object');
    const source = fieldsByName[rules.field];
    if (!source || !['select', 'choice'].includes(source.type)) {
      fail('feeRules.field must name a select or choice field in this form');
    }
    for (const [key, amount] of Object.entries(rules.amounts)) {
      if (amount !== null && (typeof amount !== 'number' || amount < 0)) fail(`feeRules: the amount for "${key}" must be 0 or more`);
    }
    // Team decision: never publish a service with a missing fee, and never treat null as K0.
    if (isPublished) {
      for (const option of source.options) {
        const amount = rules.amounts[option.value];
        if (amount === null || amount === undefined) {
          fail(`The fee for "${option.label}" has no amount. Set it before publishing.`);
        }
      }
    }
  }

  if (schema.requires !== undefined) {
    const r = schema.requires;
    if (!isObject(r) || !text(r.service) || !text(r.status) || !text(r.message)) {
      fail('requires needs a service, a status and a message');
    }
  }
}

// Returns clean data ready for Prisma: { name, slug, description, fee, isPublished, formSchema, steps }.
module.exports = function validateService(body) {
  if (!isObject(body)) fail('Send the service as a JSON object');

  const name = text(body.name);
  if (name.length < 2 || name.length > 120) fail('Name must be 2 to 120 characters');

  const slug = text(body.slug).toLowerCase();
  if (!SLUG.test(slug) || slug.length < 3 || slug.length > 60) {
    fail('Slug must be 3 to 60 lowercase letters, numbers and hyphens, e.g. event-permit');
  }

  const description = text(body.description);
  if (description.length > 500) fail('Description must be 500 characters or fewer');

  const fee = Number(body.fee ?? 0);
  if (!Number.isFinite(fee) || fee < 0 || fee > 1000000) fail('Fee must be a number from 0 to 1,000,000 kwacha');
  if (Math.round(fee * 100) !== fee * 100) fail('Fee can have at most 2 decimal places (ngwee)');

  if (body.isPublished !== undefined && typeof body.isPublished !== 'boolean') fail('isPublished must be true or false');
  const isPublished = body.isPublished === true;

  if (!Array.isArray(body.workflowSteps) || body.workflowSteps.length === 0) fail('Add at least one approval step');
  if (body.workflowSteps.length > 10) fail('Use 10 approval steps or fewer');
  const steps = body.workflowSteps.map((step, i) => {
    const stepName = text(step?.name);
    if (stepName.length < 2 || stepName.length > 80) fail(`Approval step ${i + 1}: name must be 2 to 80 characters`);
    if (!STEP_ROLES.includes(step.roleRequired)) fail(`Approval step ${i + 1}: role must be OFFICER or ADMIN`);
    return { stepOrder: i + 1, name: stepName, roleRequired: step.roleRequired };
  });

  checkFormSchema(body.formSchema, isPublished);

  return { name, slug, description: description || null, fee, isPublished, formSchema: body.formSchema, steps };
};

module.exports.FIELD_TYPES = FIELD_TYPES;
module.exports.checkFormSchema = checkFormSchema;   // a form on its own (form versions, D4)
