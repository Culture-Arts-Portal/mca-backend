// Excel check by content (src/modules/documents/xlsxCheck.js).
// The test builds tiny ZIP files in memory with chosen file names inside, so no real files are needed.
const { isZip, zipEntryNames, spreadsheetKind } = require('../src/modules/documents/xlsxCheck');

// A minimal, valid ZIP ("stored", no compression) containing empty files with these names.
function makeZip(names) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of names) {
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, eocd]);
}

const XLSX_FILES = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'];

test('reads the names of the files inside a ZIP', () => {
  expect(zipEntryNames(makeZip(XLSX_FILES))).toEqual(XLSX_FILES);
});

test('a ZIP with xl/workbook.xml and no macros is an .xlsx', () => {
  expect(spreadsheetKind(makeZip(XLSX_FILES))).toBe('xlsx');
});

test('a workbook with xl/vbaProject.bin (macros) is an .xlsm', () => {
  expect(spreadsheetKind(makeZip([...XLSX_FILES, 'xl/vbaProject.bin']))).toBe('xlsm');
});

test('a Word file (.docx) or any other ZIP is not a spreadsheet', () => {
  expect(spreadsheetKind(makeZip(['[Content_Types].xml', 'word/document.xml']))).toBeNull();
  expect(spreadsheetKind(makeZip(['photo.jpg']))).toBeNull();
});

test('an old .xls (not a ZIP) is not detected as a spreadsheet', () => {
  const xls = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...Buffer.alloc(100)]);
  expect(isZip(xls)).toBe(false);
  expect(spreadsheetKind(xls)).toBeNull();
});

test('a file renamed .xlsx that is really a PDF is not a spreadsheet', () => {
  expect(spreadsheetKind(Buffer.from('%PDF-1.7 fake workbook'))).toBeNull();
});

test('a broken or cut-off ZIP is refused, never crashes', () => {
  const zip = makeZip(XLSX_FILES);
  expect(spreadsheetKind(zip.subarray(0, zip.length - 10))).toBeNull(); // end record cut off
  const lying = Buffer.from(zip);
  lying.writeUInt32LE(0xffffff00, lying.length - 6); // central directory offset points outside the file
  expect(spreadsheetKind(lying)).toBeNull();
  expect(spreadsheetKind(Buffer.from('PK\u0003\u0004'))).toBeNull();
});

test('a "workbook" path that only looks similar does not count', () => {
  expect(spreadsheetKind(makeZip(['xl/workbook.xml.bak', 'other/xl/workbook.xml']))).toBeNull();
});
