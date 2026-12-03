// Runs before every test file (package.json "jest.setupFiles").
// Since the status hook generates PDFs (GS1, GS2, letters...), any test that submits or changes a status
// writes files. This keeps them out of the real ./storage folder: unless a test file picks its own
// temporary folder (it sets UPLOAD_DIR itself, after this runs), files go to one under the OS temp folder.
const os = require('os');
const path = require('path');

process.env.UPLOAD_DIR = path.join(os.tmpdir(), 'mca-jest-storage');
