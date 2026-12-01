// The counters table (migration 2). Needs the Docker database, like the other database tests.
require('dotenv').config({ quiet: true });
const prisma = require('../src/config/db');
const { nextNumber, nextValue, format, lusakaYear } = require('../src/utils/counters');

// A year nobody uses, so these tests never touch the real MCA/INV numbers
const TEST_YEAR = 1999;

afterAll(async () => {
  await prisma.counter.deleteMany({ where: { year: TEST_YEAR } });
  await prisma.$disconnect();
});

test('the first number is 1 and then it goes up by 1', async () => {
  await prisma.counter.deleteMany({ where: { name: 'MCA', year: TEST_YEAR } });
  expect(await nextValue('MCA', TEST_YEAR)).toBe(1);
  expect(await nextValue('MCA', TEST_YEAR)).toBe(2);
});

test('each name has its own counter', async () => {
  await prisma.counter.deleteMany({ where: { year: TEST_YEAR } });
  await nextValue('MCA', TEST_YEAR);
  expect(await nextValue('INV', TEST_YEAR)).toBe(1);
});

test('50 calls at the same moment never get the same number', async () => {
  await prisma.counter.deleteMany({ where: { name: 'RCP', year: TEST_YEAR } });
  const values = await Promise.all(Array.from({ length: 50 }, () => nextValue('RCP', TEST_YEAR)));
  expect(new Set(values).size).toBe(50);
  expect(Math.max(...values)).toBe(50);
});

test('a rolled-back transaction gives its number back', async () => {
  await prisma.counter.deleteMany({ where: { name: 'CRT', year: TEST_YEAR } });
  await expect(prisma.$transaction(async (tx) => {
    await nextValue('CRT', TEST_YEAR, tx);
    throw new Error('something failed after the number was taken');
  })).rejects.toThrow('something failed');
  expect(await nextValue('CRT', TEST_YEAR)).toBe(1);
});

test('numbers look like MCA-YYYY-NNNNN and go past 99999', async () => {
  expect(format('MCA', 2026, 1)).toBe('MCA-2026-00001');
  await prisma.counter.upsert({
    where: { name_year: { name: 'INV', year: TEST_YEAR } },
    update: { value: 99999 }, create: { name: 'INV', year: TEST_YEAR, value: 99999 },
  });
  expect(format('INV', TEST_YEAR, await nextValue('INV', TEST_YEAR))).toBe('INV-1999-100000');
});

test('the year is Lusaka time (UTC+2)', () => {
  expect(lusakaYear(new Date('2026-12-31T22:30:00Z'))).toBe(2027);
  expect(lusakaYear(new Date('2026-12-31T21:30:00Z'))).toBe(2026);
});

test('an unknown counter name is refused', async () => {
  await expect(nextNumber('XYZ')).rejects.toThrow('Unknown counter');
  await expect(nextValue('INVOICE', TEST_YEAR)).rejects.toThrow('Unknown counter');
});
