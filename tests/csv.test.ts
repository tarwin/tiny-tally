import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvMoney, toCsv } from '../src/shared/csv.ts';

test('toCsv keeps formula-looking text as text, and numbers as numbers', () => {
  assert.equal(toCsv([['=HYPERLINK("x")', '+1 call', '@SUM(A1)', '-cmd', '-12.50', '12', 'plain']]),
    `"'=HYPERLINK(""x"")",'+1 call,'@SUM(A1),'-cmd,-12.50,12,plain\r\n`);
});

test('csvMoney formats 0, 2 and 3 decimal currencies', () => {
  assert.equal(csvMoney(123450), '1234.50');
  assert.equal(csvMoney(1500, 0), '1500');
  assert.equal(csvMoney(-12345, 3), '-12.345');
});
