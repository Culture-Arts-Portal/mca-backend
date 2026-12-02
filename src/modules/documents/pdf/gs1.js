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
const { formatDate, formatKwacha } = require('../../notifications/emailTemplates');

const NEVER_PRINTED = ['nrc']; // D15
const MASKED = ['accountNumber']; // D18: bank details
const CONSENT = 'The applicant agrees that the Ministry of Culture and Arts may use the information in this '
  + 'application to process it, and may share it with other government offices only where the law requires.';

// A date without the time, in Lusaka: "2 Dec 2026"
const formatDay = (value) => formatDate(value).replace(/, \d\d:\d\d$/, '');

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
  if (isMoney(field) && Number.isFinite(Number(value))) return formatKwacha(value);
  return String(value);
}

// A money answer: a number field whose label ends with "(K)", e.g. "Cost (K)" (kwacha, D3)
const isMoney = (field) => field?.type === 'number' && /\(K\)\s*$/.test(field.label || '');

// Totals come from the schema itself: a field with validation.notMoreThanTotal: "budgetItems.amount"
// means "the budgetItems table is totalled on its amount column, and this answer is what's requested".
// So the grant budget prints with its total and the amount requested, and any future service with the
// same rule gets the same, with nothing hard-coded to the grant.
function tableTotals(formSchema) {
  const totals = {};
  for (const field of (formSchema?.steps || []).flatMap((s) => s.fields || [])) {
    const rule = field.validation?.notMoreThanTotal;
    if (typeof rule !== 'string' || !rule.includes('.')) continue;
    const [table, column] = rule.split('.');
    totals[table] = { column, requestedField: field };
  }
  return totals;
}

// A repeater answer as a table; with a total row (and the amount requested) when the schema asks for one
function repeaterTable(field, items, docNames, total, formData) {
  const subFields = (field.fields || []).filter((f) => !NEVER_PRINTED.includes(f.name));
  const cell = (f, text, extra = {}) => ({ text, fontSize: 9, alignment: isMoney(f) ? 'right' : 'left', ...extra });

  const body = [
    subFields.map((f) => cell(f, f.label, { bold: true })),
    ...items.map((item) => subFields.map((f) => cell(f, answerText(f, item?.[f.name], docNames)))),
  ];

  let totalRow = null; // index of the "Total" row, to draw a stronger line above it
  if (total) {
    totalRow = body.length;
    const sum = items.reduce((acc, item) => acc + (Number(item?.[total.column]) || 0), 0);
    body.push(subFields.map((f, i) => {
      if (f.name === total.column) return cell(f, formatKwacha(sum), { bold: true });
      return cell(f, i === 0 ? 'Total' : '', { bold: true });
    }));
    const requested = total.requestedField;
    if (requested && requested.name in (formData || {})) {
      body.push(subFields.map((f, i) => {
        if (f.name === total.column) return cell(f, answerText(requested, formData[requested.name], docNames), { bold: true });
        return cell(f, i === 0 ? requested.label : '', { bold: true });
      }));
    }
  }

  return [
    { text: field.label, bold: true, margin: [0, 4, 0, 2] },
    {
      table: {
        headerRows: 1,
        widths: subFields.map((f) => (isMoney(f) ? 'auto' : '*')),
        body,
      },
      layout: {
        // strong lines: above and below the header, above the total, at the bottom; thin lines between items
        hLineWidth: (i, node) => ([0, 1, totalRow, node.table.body.length].includes(i) ? 0.8 : 0.3),
        vLineWidth: () => 0,
        paddingTop: () => 3,
        paddingBottom: () => 3,
      },
      margin: [0, 0, 0, 8],
    },
  ];
}

// Annex B: the answers, step by step. Only fields that were answered (showIf-hidden ones are absent).
function annexB(formSchema, formData, docNames) {
  const totals = tableTotals(formSchema);
  // Answers printed under their table instead of on their own row (e.g. the amount requested)
  const shownWithTable = new Set(Object.values(totals).map((t) => t.requestedField.name));

  const content = [];
  for (const step of formSchema?.steps || []) {
    const rows = [];
    const repeaters = [];
    for (const field of step.fields || []) {
      if (NEVER_PRINTED.includes(field.name) || !(field.name in (formData || {}))) continue;
      const value = formData[field.name];
      if (field.type === 'repeater') {
        const items = Array.isArray(value) ? value : [];
        if (items.length === 0 || !(field.fields || []).some((f) => !NEVER_PRINTED.includes(f.name))) continue;
        repeaters.push(...repeaterTable(field, items, docNames, totals[field.name], formData));
      } else if (shownWithTable.has(field.name) && Object.entries(totals).some(([t, v]) => v.requestedField.name === field.name && Array.isArray(formData[t]) && formData[t].length)) {
        continue; // printed as the last row of its table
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
//       documents: [{ id, fieldName, originalName }],
//       requiredRegistration: { referenceNo, certificateNo, validFrom, validTo } | null   (the grant only),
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
      // The grant: the artist registration it relies on (D9), with its certificate (team lead's decision)
      ...(d.requiredRegistration
        ? [detailsTable([
          ['Approved artist registration', d.requiredRegistration.referenceNo],
          ['Registration certificate', d.requiredRegistration.certificateNo],
          ['Certificate valid', d.requiredRegistration.validFrom
            ? `${formatDay(d.requiredRegistration.validFrom)} to ${formatDay(d.requiredRegistration.validTo)}`
            : '—'],
        ])]
        : []),
      documents.length
        ? { ul: documents.map((doc) => `${doc.originalName} (${doc.fieldName || 'document'})`), margin: [0, 0, 0, 8] }
        : { text: 'No documents uploaded.', italics: true },
    ],
  });
}

const buildGs1 = (data) => renderPdf(gs1Definition(data));

module.exports = { buildGs1, gs1Definition, answerText, tableTotals, NEVER_PRINTED };
