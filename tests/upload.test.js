// Reading uploads with multer (src/modules/documents/upload.js), on a tiny test app.
// Settings for the test (there's no .env on GitHub). Must come BEFORE requiring the error handler.
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.PORT = '5000';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.JWT_SECRET = 'test-only-secret-not-used-anywhere-real-123';

const express = require('express');
const request = require('supertest');
const { readUpload, MAX_FILE_MB, MAX_FILES } = require('../src/modules/documents/upload');
const errorHandler = require('../src/middleware/errorHandler');

// A route that only reports what multer read
const app = express();
app.post('/upload', readUpload, (req, res) => {
  res.json({
    success: true,
    data: { fieldName: req.body.fieldName, files: req.files.map((f) => ({ name: f.originalname, size: f.size })) },
    message: 'Read',
  });
});
app.use(errorHandler);

const pdf = Buffer.from('%PDF-1.7 test file');

test('reads the text fields and the files into memory', async () => {
  const res = await request(app).post('/upload')
    .field('serviceSlug', 'event-permit')
    .field('fieldName', 'workPermits')
    .attach('files', pdf, 'permit-1.pdf')
    .attach('files', pdf, 'permit-2.pdf');

  expect(res.status).toBe(200);
  expect(res.body.data.fieldName).toBe('workPermits');
  expect(res.body.data.files).toEqual([
    { name: 'permit-1.pdf', size: pdf.length },
    { name: 'permit-2.pdf', size: pdf.length },
  ]);
});

test(`a file over ${MAX_FILE_MB} MB is refused with a 400`, async () => {
  const big = Buffer.alloc(MAX_FILE_MB * 1024 * 1024 + 1);
  const res = await request(app).post('/upload').attach('files', big, 'huge.mp4');

  expect(res.status).toBe(400);
  expect(res.body).toEqual({ success: false, data: null, message: `Each file must be ${MAX_FILE_MB} MB or smaller` });
});

test(`more than ${MAX_FILES} files at once are refused`, async () => {
  let req = request(app).post('/upload');
  for (let i = 0; i <= MAX_FILES; i += 1) req = req.attach('files', pdf, `f${i}.pdf`);
  const res = await req;

  expect(res.status).toBe(400);
  expect(res.body.message).toBe(`Send at most ${MAX_FILES} files at once`);
});

test('files under another form field name are refused', async () => {
  const res = await request(app).post('/upload').attach('document', pdf, 'letter.pdf');

  expect(res.status).toBe(400);
  expect(res.body.message).toBe('Send the files in a form field called "files"');
});
