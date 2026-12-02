// Week 6 documents: GS1, letters, GS3 and the signature block. Made-up test data only.
const { gs1Definition, buildGs1, answerText } = require('../src/modules/documents/pdf/gs1');
const { letterDefinition, buildLetter, KINDS } = require('../src/modules/documents/pdf/letter');
const { gs3Definition, buildGs3, verifyUrl } = require('../src/modules/documents/pdf/gs3');
const artistSchema = require('../prisma/form-schemas/artist-registration.json');

// All the text in a document definition (including lists and QR codes)
function allText(node) {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(allText).join(' ');
  if (typeof node === 'object') return ['text', 'stack', 'columns', 'ul', 'ol', 'table', 'body', 'qr'].map((k) => allText(node[k])).join(' ');
  return '';
}
// Every QR code in a definition
const qrCodes = (node) => (node == null || typeof node !== 'object' ? [] : [
  ...(node.qr ? [node.qr] : []),
  ...Object.values(node).flatMap((v) => (Array.isArray(v) ? v.flatMap(qrCodes) : qrCodes(v))),
]);

const signature = { signerName: 'Test Admin', role: 'ADMIN', signedAt: '2026-12-02T08:00:00Z' };

// ---------- GS1 ----------

const gs1Data = (formData, extra = {}) => ({
  referenceNo: 'MCA-2026-00012',
  serviceName: 'Artist / Creative Registration',
  submittedAt: '2026-12-02T08:00:00Z',
  applicant: { name: 'Test Citizen', email: 'test.citizen@example.test', phone: '0970000001' },
  formSchema: artistSchema,
  formData,
  documents: [{ id: 41, fieldName: 'workSamples', originalName: 'jest-sample.pdf' }],
  declaration: { typedName: 'Test Citizen', agreed: true, signedAt: '2026-12-02T08:00:00Z' },
  ...extra,
});

test('GS1 has the case details, consent, the declaration with the typed name, and annexes A-C', () => {
  const text = allText(gs1Definition(gs1Data({ workSamples: [41] })).content);
  expect(text).toContain('APPLICATION FOR A GOVERNMENT SERVICE');
  expect(text).toContain('Form GS1');
  expect(text).toContain('MCA-2026-00012');
  expect(text).toContain('Consent');
  expect(text).toContain('[X] I agree');
  expect(text).toContain('Signed (typed name): Test Citizen');
  expect(text).toContain(artistSchema.declaration.slice(0, 30));
  expect(text).toContain('Annex A: Applicant details');
  expect(text).toContain('Annex B: Service details');
  expect(text).toContain('Annex C: Eligibility');
  expect(text).toContain('jest-sample.pdf (workSamples)');
});

test('GS1 Annex B labels answers from the form_schema: choice labels, file names, skipped unanswered fields', () => {
  const choice = artistSchema.steps.flatMap((s) => s.fields).find((f) => f.type === 'choice');
  const answer = choice.options[choice.options.length - 1];
  const text = allText(gs1Definition(gs1Data({ [choice.name]: answer.value, workSamples: [41] })).content);

  expect(text).toContain(choice.label);
  expect(text).toContain(answer.label); // the label, not the stored value
  expect(text).toContain('jest-sample.pdf'); // a file answer shows the document name, not its id
});

test('GS1 never prints the NRC number, and masks a bank account number (D15, D18)', () => {
  const text = allText(gs1Definition(gs1Data({ nrc: '123456/10/1' })).content);
  expect(text).not.toContain('123456/10/1');

  expect(answerText({ name: 'accountNumber', type: 'text' }, '0012345678', new Map())).toBe('••••5678');
});

test("GS1 Annex C shows the grant's artist registration with its certificate number and validity", () => {
  const text = allText(gs1Definition(gs1Data({}, {
    requiredRegistration: { referenceNo: 'MCA-2026-00003', certificateNo: 'CRT-2026-00001', validFrom: '2026-12-02T08:00:00Z', validTo: '2031-12-02T08:00:00Z' },
  })).content);
  expect(text).toContain('Approved artist registration');
  expect(text).toContain('MCA-2026-00003');
  expect(text).toContain('Registration certificate');
  expect(text).toContain('CRT-2026-00001');
  expect(text).toContain('2 Dec 2026 to 2 Dec 2031');
});

test('GS1 repeaters become a small table', () => {
  const repeater = artistSchema.steps.flatMap((s) => s.fields).find((f) => f.type === 'repeater');
  const sub = repeater.fields.find((f) => f.type === 'text' && f.name !== 'nrc');
  const text = allText(gs1Definition(gs1Data({ [repeater.name]: [{ [sub.name]: 'Jest Member One' }] })).content);
  expect(text).toContain(repeater.label);
  expect(text).toContain('Jest Member One');
});

// ---------- GS1: the grant budget table ----------

const grantSchema = require('../prisma/form-schemas/arts-grant.json');
const { tableTotals } = require('../src/modules/documents/pdf/gs1');

// The rows of the "Budget breakdown" table in Annex B, as plain text
function budgetRows(formData) {
  const content = gs1Definition(gs1Data(formData, { formSchema: grantSchema, serviceName: 'Arts Grant Application' })).content;
  const i = content.findIndex((n) => n.text === 'Budget breakdown');
  if (i === -1) return null;
  return content[i + 1].table.body.map((row) => row.map((c) => c.text));
}

const budget = {
  budgetItems: [{ item: 'Studio recording', amount: 12000 }, { item: 'Mixing and mastering', amount: 4500 }, { item: 'Album artwork', amount: 1500 }],
  amountRequested: 15000,
};

test('the schema rule notMoreThanTotal tells the GS1 which table to total', () => {
  expect(tableTotals(grantSchema)).toEqual({ budgetItems: { column: 'amount', requestedField: expect.objectContaining({ name: 'amountRequested' }) } });
});

test('GS1 prints the grant budget as a table in kwacha, with the total and the amount requested', () => {
  expect(budgetRows(budget)).toEqual([
    ['Item', 'Cost (K)'],
    ['Studio recording', 'K12,000.00'],
    ['Mixing and mastering', 'K4,500.00'],
    ['Album artwork', 'K1,500.00'],
    ['Total', 'K18,000.00'],
    ["Amount you're asking for (K)", 'K15,000.00'],
  ]);
});

test('the amount requested is printed once, under the table, not again as its own row', () => {
  const text = allText(gs1Definition(gs1Data(budget, { formSchema: grantSchema })).content);
  expect(text.split("Amount you're asking for (K)").length - 1).toBe(1);
});

test('the money column is right-aligned, so the amounts line up', () => {
  const content = gs1Definition(gs1Data(budget, { formSchema: grantSchema })).content;
  const table = content[content.findIndex((n) => n.text === 'Budget breakdown') + 1].table;
  expect(table.body[1][1].alignment).toBe('right');
  expect(table.body[1][0].alignment).toBe('left');
});

test('without budget items there is no table, and the amount requested shows as a normal row', () => {
  expect(budgetRows({ amountRequested: 5000 })).toBeNull();
  expect(allText(gs1Definition(gs1Data({ amountRequested: 5000 }, { formSchema: grantSchema })).content)).toContain('K5,000.00');
});

test('repeaters without a total rule (e.g. group members) have no total row', () => {
  const repeater = artistSchema.steps.flatMap((s) => s.fields).find((f) => f.type === 'repeater');
  const sub = repeater.fields.find((f) => f.type === 'text');
  const content = gs1Definition(gs1Data({ [repeater.name]: [{ [sub.name]: 'Jest Member' }] })).content;
  const table = content[content.findIndex((n) => n.text === repeater.label) + 1].table;
  expect(table.body.map((r) => r[0].text)).not.toContain('Total');
});

// ---------- Letters ----------

test('there is a letter for each decision', () => {
  expect(KINDS).toEqual(['DECISION_PAYMENT', 'ARTIST_CERTIFICATE', 'EVENT_PERMIT', 'GRANT_AWARD']);
});

test('the decision letter asks for payment with the invoice and amount, and is signed', () => {
  const text = allText(letterDefinition('DECISION_PAYMENT', {
    referenceNo: 'MCA-2026-00012', serviceName: 'Event / Performance Permit', citizenName: 'Test Citizen', amount: '1500', invoiceNo: 'INV-2026-00007', signature,
  }).content);
  expect(text).toContain('Our reference: MCA-2026-00012');
  expect(text).toContain('approved for payment');
  expect(text).toContain('K1,500.00');
  expect(text).toContain('INV-2026-00007');
  expect(text).toContain('Digitally signed by: Test Admin (ADMIN)');
  expect(text).toContain('Reason: MCA-2026-00012');
  expect(text).toContain('Location: Ministry of Culture and Arts, Head Office, Lusaka');
  expect(text).toContain('2 Dec 2026, 10:00');
});

test('the station in the signature block comes from MINISTRY_STATION', () => {
  const before = process.env.MINISTRY_STATION;
  process.env.MINISTRY_STATION = 'Livingstone Office';
  try {
    const text = allText(letterDefinition('DECISION_PAYMENT', { referenceNo: 'MCA-2026-00012', signature }).content);
    expect(text).toContain('Location: Ministry of Culture and Arts, Livingstone Office');
  } finally {
    if (before === undefined) delete process.env.MINISTRY_STATION; else process.env.MINISTRY_STATION = before;
  }
});

test('the event permit letter lists the conditions; the award letter shows the grant amount', () => {
  const permit = allText(letterDefinition('EVENT_PERMIT', { certificateNo: 'CRT-2026-00003', conditions: ['End by 22:00', 'First aid on site'], signature }).content);
  expect(permit).toContain('Conditions');
  expect(permit).toContain('End by 22:00');
  expect(permit).toContain('CRT-2026-00003');

  const award = allText(letterDefinition('GRANT_AWARD', { grantAmount: 25000, signature }).content);
  expect(award).toContain('K25,000.00');
});

test('an unknown letter is a programming error', () => {
  expect(() => letterDefinition('BANANA')).toThrow('Unknown letter: BANANA');
});

// ---------- GS3 ----------

const gs3Data = {
  certificateNo: 'CRT-2026-00003',
  verificationCode: 'q7Zt_3kP9aB2xY8mN4cR1w',
  holderName: 'Test Citizen',
  serviceName: 'Artist / Creative Registration',
  referenceNo: 'MCA-2026-00012',
  validFrom: '2026-12-02T08:00:00Z',
  validTo: '2027-12-02T08:00:00Z',
  conditions: ['Valid for performances in Zambia'],
  signature,
};

test('GS3 shows the authority, number, holder, validity, conditions and the signature block', () => {
  const text = allText(gs3Definition(gs3Data).content);
  expect(text).toContain('AUTHORISATION DOCUMENT');
  expect(text).toContain('Form GS3');
  expect(text).toContain('Ministry of Culture and Arts');
  expect(text).toContain('CRT-2026-00003');
  expect(text).toContain('Test Citizen');
  expect(text).toContain('2 Dec 2027'); // valid to
  expect(text).toContain('Valid for performances in Zambia');
  expect(text).toContain('Digitally signed by: Test Admin (ADMIN)');
  expect(gs3Definition(gs3Data).watermark.text).toContain('SPECIMEN');
});

test('the GS3 QR code links to the verify page with the verification code, from PUBLIC_VERIFY_URL', () => {
  const before = process.env.PUBLIC_VERIFY_URL;
  process.env.PUBLIC_VERIFY_URL = 'http://192.168.1.25:5000/api/verify/';
  try {
    expect(qrCodes(gs3Definition(gs3Data))).toEqual(['http://192.168.1.25:5000/api/verify/q7Zt_3kP9aB2xY8mN4cR1w']);
  } finally {
    if (before === undefined) delete process.env.PUBLIC_VERIFY_URL; else process.env.PUBLIC_VERIFY_URL = before;
  }
  expect(verifyUrl('abc', 'http://localhost:5000/api/verify')).toBe('http://localhost:5000/api/verify/abc');
});

test('a GS3 without a verification code is refused (it would have no working QR code)', () => {
  expect(() => gs3Definition({ ...gs3Data, verificationCode: undefined })).toThrow('verification code');
});

// ---------- All render ----------

test('GS1, the letters and GS3 render as real PDFs', async () => {
  const pdfs = [
    await buildGs1(gs1Data({ workSamples: [41] })),
    ...(await Promise.all(KINDS.map((k) => buildLetter(k, { referenceNo: 'MCA-2026-00012', signature })))),
    await buildGs3(gs3Data),
  ];
  for (const pdf of pdfs) expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
});
