// src/modules/documents/pdf/gs1.js
// GS1 "Application for a Government Service", generated at SUBMITTED and signed by the applicant
// (typed name + declaration tick). Seen by the applicant and the staff on the case.
//
//   Case details, applicant, consent, the applicant's declaration
//   Annex A  applicant details
//   Annex B  service details: every form answer, labelled from the form_schema
//   Annex C  eligibility: the uploaded documents; for the grant, the approved artist registration
//
// Privacy (D15, D18): the NRC number is never printed (no ID line for individuals; organisations show
// their PACRA number, which is a form answer), and a bank account number shows only its last 4 digits.
// Fields we don't collect (passport, representative, village) simply never appear.
const { renderPdf, baseDocument, header, detailsTable } = require('./render');
const { declarationBlock } = require('./signatureBlock');
const { formatDate } = require('../../notifications/emailTemplates');

const NEVER_PRINTED = ['nrc']; // D15
const MASKED = ['accountNumber']; // D18: bank details
const CONSENT = 'The applicant agrees that the Ministry of Culture and Arts may use the information in this '
  + 'application to process it, and may share it with other government offices only where the law requires.';

const mask = (value) => {
  const s = String(value);
  return s.length <= 4 ? '••••' : `••••${s.slice(-4)}`;
};

// One answer as text, using the field's labels: choice/select -> the option's label, checkbox -> Yes/No,
// file -> the names of the uploaded documents, repeater -> handled by the caller.
function answerText(field, value, docNames) {
  if (value === undefined || value === null || value === '') return '—';
  if (MASKED.includes(field.name)) return mask(value);
  if (field.type === 'choice' || field.type === 'select') {
    const option = (field.options || []).find((o) => o.value === value);
    return option ? option.label : String(value);
  }
  if (field.type === 'checkbox') return value ? 'Yes' : 'No';
  if (field.type === 'file') {
    const ids = Array.isArray(value) ? value : [value];
    return ids.map((id) => docNames.get(Number(id)) || `Document ${id}`).join(', ') || '—';
  }
  if (field.type === 'date') return formatDate(value).replace(/, \d\d:\d\d$/, '');
  return String(value);
}

// Annex B: the answers, step by step. Only fields that were answered (showIf-hidden ones are absent).
function annexB(formSchema, formData, docNames) {
  const content = [];
  for (const step of formSchema?.steps || []) {
    const rows = [];
    const repeaters = [];
    for (const field of step.fields || []) {
      if (NEVER_PRINTED.includes(field.name) || !(field.name in (formData || {}))) continue;
      const value = formData[field.name];
      if (field.type === 'repeater') {
        const subFields = (field.fields || []).filter((f) => !NEVER_PRINTED.includes(f.name));
        const items = Array.isArray(value) ? value : [];
        if (items.length === 0 || subFields.length === 0) continue;
        repeaters.push(
          { text: field.label, bold: true, margin: [0, 4, 0, 2] },
          {
            table: {
              headerRows: 1,
              widths: subFields.map(() => '*'),
              body: [
                subFields.map((f) => ({ text: f.label, bold: true, fontSize: 9 })),
                ...items.map((item) => subFields.map((f) => ({ text: answerText(f, item?.[f.name], docNames), fontSize: 9 }))),
              ],
            },
            layout: 'lightHorizontalLines',
            margin: [0, 0, 0, 8],
          },
        );
      } else {
        rows.push([field.label || field.name, answerText(field, value, docNames)]);
      }
    }
    if (rows.length || repeaters.length) {
      content.push({ text: step.title || step.id, bold: true, margin: [0, 6, 0, 2] });
      if (rows.length) content.push(detailsTable(rows));
      content.push(...repeaters);
    }
  }
  return content.length ? content : [{ text: 'No answers.', italics: true }];
}

// d = { referenceNo, submittedAt, serviceName, applicant: { name, email, phone }, formSchema, formData,
//       documents: [{ id, fieldName, originalName }], requiredRegistration: { referenceNo } | null,
//       declaration: { typedName, agreed, signedAt } }
function gs1Definition(d = {}) {
  const documents = d.documents || [];
  const docNames = new Map(documents.map((doc) => [doc.id, doc.originalName]));

  return baseDocument({
    title: `GS1 ${d.referenceNo || ''}`.trim(),
    content: [
      ...header('APPLICATION FOR A GOVERNMENT SERVICE', 'Form GS1'),
      { text: 'Case details', style: 'section' },
      detailsTable([
        ['Reference number', d.referenceNo],
        ['Service', d.serviceName],
        ['Submitted', formatDate(d.submittedAt)],
        ['Applicant', d.applicant?.name],
      ]),
      { text: 'Consent', style: 'section' },
      { text: CONSENT, fontSize: 9, margin: [0, 0, 0, 4] },
      declarationBlock({ text: d.formSchema?.declaration, ...d.declaration }),

      { text: 'Annex A: Applicant details', style: 'section', pageBreak: 'before' },
      detailsTable([
        ['Name', d.applicant?.name],
        ['Email', d.applicant?.email],
        ['Phone', d.applicant?.phone],
      ]),

      { text: 'Annex B: Service details', style: 'section' },
      ...annexB(d.formSchema, d.formData, docNames),

      { text: 'Annex C: Eligibility', style: 'section' },
      ...(d.requiredRegistration
        ? [detailsTable([['Approved artist registration', d.requiredRegistration.referenceNo]])]
        : []),
      documents.length
        ? { ul: documents.map((doc) => `${doc.originalName} (${doc.fieldName || 'document'})`), margin: [0, 0, 0, 8] }
        : { text: 'No documents uploaded.', italics: true },
    ],
  });
}

const buildGs1 = (data) => renderPdf(gs1Definition(data));

module.exports = { buildGs1, gs1Definition, answerText, NEVER_PRINTED };
