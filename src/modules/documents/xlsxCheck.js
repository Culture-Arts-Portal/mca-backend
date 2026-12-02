// src/modules/documents/xlsxCheck.js
// Is this ZIP file a real Excel workbook (.xlsx), and without macros?
//
// An .xlsx is a ZIP archive. We read only the ZIP's table of contents (the "central directory" at the
// end of the file): the list of file names inside. Nothing is unpacked, so a "ZIP bomb" can't hurt us.
//
//   .xlsx  = a ZIP containing xl/workbook.xml                        -> accepted (grant budget only)
//   .xlsm  = the same, plus xl/vbaProject.bin (macros: code that runs) -> refused
//   .xls   = not a ZIP at all (the old binary format)                  -> refused (not detected as xlsx)
//   any other ZIP (or a broken one)                                    -> refused
// Pure Node, no library, so it can be tested with Jest (tests/xlsxCheck.test.js).

const EOCD_SIGNATURE = 0x06054b50; // "end of central directory" record
const CENTRAL_SIGNATURE = 0x02014b50; // one entry of the central directory
const MAX_ENTRIES = 5000; // a real workbook has a few dozen; more is suspicious

const isZip = (buffer) => Buffer.isBuffer(buffer) && buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50;

// The names of the files inside a ZIP, or null if the ZIP's table of contents can't be read safely.
function zipEntryNames(buffer) {
  if (!isZip(buffer) || buffer.length < 22) return null;

  // The end record is in the last 22 bytes, plus up to 65,535 bytes of comment.
  const searchFrom = Math.max(0, buffer.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= searchFrom; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) { eocd = i; break; }
  }
  if (eocd === -1) return null;

  const count = buffer.readUInt16LE(eocd + 10);
  const size = buffer.readUInt32LE(eocd + 12);
  const offset = buffer.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES || offset + size > eocd) return null;

  const names = [];
  let pos = offset;
  for (let n = 0; n < count; n += 1) {
    if (pos + 46 > eocd || buffer.readUInt32LE(pos) !== CENTRAL_SIGNATURE) return null;
    const nameLength = buffer.readUInt16LE(pos + 28);
    const extraLength = buffer.readUInt16LE(pos + 30);
    const commentLength = buffer.readUInt16LE(pos + 32);
    const nameEnd = pos + 46 + nameLength;
    if (nameEnd > eocd) return null;
    names.push(buffer.toString('utf8', pos + 46, nameEnd));
    pos = nameEnd + extraLength + commentLength;
  }
  return names;
}

// 'xlsx', 'xlsm' (has macros) or null (not an Excel workbook)
function spreadsheetKind(buffer) {
  const names = zipEntryNames(buffer);
  if (!names || !names.includes('xl/workbook.xml')) return null;
  return names.includes('xl/vbaProject.bin') ? 'xlsm' : 'xlsx';
}

module.exports = { isZip, zipEntryNames, spreadsheetKind };
