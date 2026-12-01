// src/modules/documents/storage.js
// Saves and deletes files on the server's disk, inside UPLOAD_DIR (default ./storage, kept out of Git).
//
// Safety rules:
// - Every file gets a random name (e.g. uploads/3f9c...e1.pdf). The citizen's own file name is
//   never used as a path, so a name like "../../server.js" can't escape the folder.
// - The database stores the path RELATIVE to UPLOAD_DIR, so the folder can move without changing data.
// - resolve() refuses any path that would end up outside UPLOAD_DIR.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const FOLDERS = ['uploads', 'generated']; // citizens' uploads, and the PDFs we generate (GS1, GS2, GS3...)

// Read when needed (not once at start-up), so tests can point it at a temporary folder.
const root = () => path.resolve(process.env.UPLOAD_DIR || './storage');

// Turns a stored relative path into a full path, refusing anything outside UPLOAD_DIR.
function resolve(relativePath) {
  if (typeof relativePath !== 'string' || relativePath === '') throw new Error('No file path given');
  const base = root();
  const full = path.resolve(base, relativePath);
  if (!full.startsWith(base + path.sep)) throw new Error('File path is outside the storage folder');
  return full;
}

// Saves a buffer under a new random name. `ext` comes from the DETECTED type (e.g. 'pdf'), never
// from the citizen's file name. Returns the relative path to store in the database.
async function save(buffer, { ext, folder = 'uploads' } = {}) {
  if (!FOLDERS.includes(folder)) throw new Error(`Unknown storage folder: ${folder}`);
  const safeExt = /^[a-z0-9]{1,5}$/.test(ext || '') ? ext : 'bin';
  const relativePath = `${folder}/${crypto.randomUUID()}.${safeExt}`;
  const full = resolve(relativePath);

  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, buffer, { flag: 'wx' }); // 'wx' = never overwrite an existing file
  return relativePath;
}

// Deletes a stored file. Deleting a file that is already gone is not an error.
async function remove(relativePath) {
  await fs.rm(resolve(relativePath), { force: true });
}

module.exports = { save, remove, resolve, FOLDERS };
