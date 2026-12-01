// File saving (src/modules/documents/storage.js). Uses a temporary folder, never ./storage.
const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mca-storage-test-'));
process.env.UPLOAD_DIR = tempDir;

const { save, remove, resolve } = require('../src/modules/documents/storage');

afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

test('save writes the file under a random name and returns a relative path', async () => {
  const rel = await save(Buffer.from('%PDF-1.7 test'), { ext: 'pdf' });

  expect(rel).toMatch(/^uploads\/[0-9a-f-]{36}\.pdf$/);
  expect(fs.readFileSync(path.join(tempDir, rel), 'utf8')).toBe('%PDF-1.7 test');
});

test('two saves of the same content never get the same name', async () => {
  const a = await save(Buffer.from('same'), { ext: 'pdf' });
  const b = await save(Buffer.from('same'), { ext: 'pdf' });
  expect(a).not.toBe(b);
});

test('generated documents go to the generated folder', async () => {
  expect(await save(Buffer.from('gs3'), { ext: 'pdf', folder: 'generated' })).toMatch(/^generated\//);
});

test('an unknown folder is refused', async () => {
  await expect(save(Buffer.from('x'), { ext: 'pdf', folder: '../outside' })).rejects.toThrow('Unknown storage folder');
});

test('a strange extension is replaced by .bin', async () => {
  expect(await save(Buffer.from('x'), { ext: 'pdf/../../x' })).toMatch(/\.bin$/);
  expect(await save(Buffer.from('x'), {})).toMatch(/\.bin$/);
});

test('resolve refuses paths that leave the storage folder', () => {
  expect(() => resolve('../../etc/passwd')).toThrow('outside the storage folder');
  expect(() => resolve(path.resolve('/somewhere/else.pdf'))).toThrow('outside the storage folder');
  expect(() => resolve('')).toThrow('No file path given');
});

test('remove deletes the file, and removing it again is not an error', async () => {
  const rel = await save(Buffer.from('to delete'), { ext: 'pdf' });
  await remove(rel);
  expect(fs.existsSync(path.join(tempDir, rel))).toBe(false);
  await expect(remove(rel)).resolves.toBeUndefined();
});
