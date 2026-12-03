// The password_resets table (migration 20261203110000_password_resets), for Person 2's forgot password.
// Checks the database's own rules, so the reset code can only ever be stored as its SHA-256.
// Needs the Docker database running and migrated.
require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const prisma = require('../src/config/db');

const sha256 = (code) => crypto.createHash('sha256').update(code).digest('hex');
const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000);

let user;

beforeAll(async () => {
  user = await prisma.user.create({
    data: { name: 'Reset Tester', email: `reset.table.${Date.now()}@mca.test`, passwordHash: 'x', role: 'CITIZEN' },
  });
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: user.id } });   // its reset rows go with it (cascade)
  await prisma.$disconnect();
});

test('a reset row stores the SHA-256 of the code, with an expiry and no used_at yet', async () => {
  const row = await prisma.passwordReset.create({
    data: { userId: user.id, tokenHash: sha256('code-one'), expiresAt: inAnHour() },
  });
  expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  expect(row.usedAt).toBeNull();
  expect(row.createdAt).toBeInstanceOf(Date);
});

test('the database refuses anything but a lowercase 64-character hex hash', async () => {
  for (const tokenHash of ['123456', sha256('code-two').toUpperCase(), 'z'.repeat(64)]) {
    await expect(prisma.passwordReset.create({ data: { userId: user.id, tokenHash, expiresAt: inAnHour() } }))
      .rejects.toThrow();
  }
});

test('the same hash can only be stored once', async () => {
  const tokenHash = sha256('code-three');
  await prisma.passwordReset.create({ data: { userId: user.id, tokenHash, expiresAt: inAnHour() } });
  await expect(prisma.passwordReset.create({ data: { userId: user.id, tokenHash, expiresAt: inAnHour() } }))
    .rejects.toThrow();
});

test('a code can\'t expire before it was created', async () => {
  await expect(prisma.passwordReset.create({
    data: { userId: user.id, tokenHash: sha256('code-four'), expiresAt: new Date(Date.now() - 60 * 1000) },
  })).rejects.toThrow();
});

test('deleting the user (a real delete) removes their reset rows', async () => {
  const other = await prisma.user.create({
    data: { name: 'Reset Gone', email: `reset.gone.${Date.now()}@mca.test`, passwordHash: 'x', role: 'CITIZEN' },
  });
  await prisma.passwordReset.create({ data: { userId: other.id, tokenHash: sha256('code-five'), expiresAt: inAnHour() } });
  await prisma.user.delete({ where: { id: other.id } });
  expect(await prisma.passwordReset.count({ where: { userId: other.id } })).toBe(0);
});
