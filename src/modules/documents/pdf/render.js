// src/modules/documents/pdf/render.js
// Shared pieces for every generated document (GS1, GS2, letters, invoice, receipt, GS3), with pdfmake.
// A document is first described as data (a pdfmake "document definition"), then rendered to a PDF
// buffer here. Describing it as data keeps the content easy to test without reading PDF bytes.
const PdfPrinter = require('pdfmake');

// The 14 standard PDF fonts are built into every PDF reader, so no font files are needed.
const printer = new PdfPrinter({
  Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' },
});

const MINISTRY = 'MINISTRY OF CULTURE AND ARTS';
const HELP_DESK = 'Help desk: Ministry of Culture and Arts e-services (student project, not a real service).';
const WATERMARK = 'SPECIMEN - student project, not valid'; // decision A7

// Placeholder emblem (A7): a framed box, never a real coat of arms.
const emblem = {
  table: { widths: [60], body: [[{ text: 'EMBLEM\n(placeholder)', fontSize: 7, alignment: 'center', margin: [0, 14, 0, 14] }]] },
  layout: { hLineWidth: () => 0.8, vLineWidth: () => 0.8 },
  alignment: 'center',
};

// The top of every document: emblem, ministry name, the form's title and code (e.g. GS2).
function header(title, formCode) {
  return [
    { columns: [{ width: '*', text: '' }, { width: 'auto', stack: [emblem] }, { width: '*', text: '' }] },
    { text: MINISTRY, style: 'ministry', margin: [0, 6, 0, 0] },
    { text: title, style: 'title' },
    { text: formCode, style: 'formCode', margin: [0, 0, 0, 12] },
  ];
}

// Label / value rows as a two-column table. Empty values show as a dash, never "undefined".
function detailsTable(rows) {
  return {
    table: {
      widths: [150, '*'],
      body: rows.map(([label, value]) => [{ text: label, bold: true }, String(value ?? '—')]),
    },
    layout: 'lightHorizontalLines',
    margin: [0, 0, 0, 12],
  };
}

// Wraps the content with the settings every document shares.
function baseDocument({ title, content }) {
  return {
    info: { title, author: 'Ministry of Culture and Arts (SPECIMEN)', creator: 'MCA e-services portal (student project)' },
    pageSize: 'A4',
    pageMargins: [50, 40, 50, 60],
    defaultStyle: { font: 'Helvetica', fontSize: 10, lineHeight: 1.2 },
    watermark: { text: WATERMARK, opacity: 0.08, bold: true, fontSize: 40 },
    footer: (page, pages) => ({
      margin: [50, 10, 50, 0],
      columns: [
        { text: HELP_DESK, fontSize: 7, color: '#666' },
        { text: `Page ${page} of ${pages}`, fontSize: 7, alignment: 'right', width: 60 },
      ],
    }),
    styles: {
      ministry: { fontSize: 13, bold: true, alignment: 'center' },
      title: { fontSize: 12, bold: true, alignment: 'center' },
      formCode: { fontSize: 9, alignment: 'center', color: '#444' },
      section: { fontSize: 10, bold: true, margin: [0, 6, 0, 4] },
    },
    content,
  };
}

// Renders a document definition to a PDF Buffer.
function renderPdf(definition) {
  return new Promise((resolve, reject) => {
    const pdf = printer.createPdfKitDocument(definition);
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    pdf.end();
  });
}

module.exports = { renderPdf, baseDocument, header, detailsTable, MINISTRY, HELP_DESK, WATERMARK };
