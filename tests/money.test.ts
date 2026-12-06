import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMoney, parseMoney, parseRate, ratePercent } from '../src/lib/money.ts';
import { parseAmount } from '../src/lib/import/parse.ts';
import { parseOfx } from '../src/lib/import/ofx.ts';

test('tax rates typed as a percent', () => {
  assert.equal(parseRate('8.875'), 88_750);
  assert.equal(parseRate(' 7.25 % '), 72_500);
  assert.equal(parseRate('10'), 100_000);
  assert.equal(parseRate('.5'), 5_000);
  assert.equal(parseRate('0'), 0);
  for (const bad of ['', 'abc', '51', '-1', '8.12345', '100']) assert.equal(parseRate(bad), null, bad);
  assert.equal(ratePercent(88_750), '8.875');
  assert.equal(ratePercent(100_000), '10');
});

test('rupees group in lakhs and crores', () => {
  assert.match(formatMoney(12_345_678_50, 'INR'), /1,23,45,678\.50/);
});

test('amounts typed or pasted', () => {
  const cases: [string, number | null][] = [
    ['12.50', 1250], ['1,234.50', 123450], ['4.', 400], ['-7', -700], ['(12.50)', -1250],
    ['$12.50', 1250], ['A$12.50', 1250], ['-$3', -300], ['AUD 12.50', 1250], ['12.50 AUD', 1250], ['€ 40', 4000],
    ['4.d', null], ['12abc34', null], ['abc', null], ['', null], ['-', null], ['.', null], ['12 apples', null],
  ];
  for (const [text, want] of cases) assert.equal(parseMoney(text, 'AUD'), want, text);
});

test('parseAmount and OFX handle 0, 2 and 3 decimal currencies', () => {
  assert.equal(parseAmount('¥1,500', 0), 1500);
  assert.equal(parseAmount('1500.00', 0), 1500);
  assert.equal(parseAmount('1,500,000', 0), 1500000);
  assert.equal(parseAmount('$1,234.56', 2), 123456);
  assert.equal(parseAmount('1.234,56', 2), 123456);
  assert.equal(parseAmount('1,234', 2), 123400);
  assert.equal(parseAmount('12.345', 3), 12345);
  assert.equal(parseAmount('1,234.500', 3), 1234500);
  assert.equal(parseAmount('1,234', 3), 1234000);
  const ofx = '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>JPY<ACCTID>1234<STMTTRN><DTPOSTED>20260501<TRNAMT>-1500<NAME>Coffee<FITID>1</STMTTRN><BALAMT>8500</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>';
  const batch = parseOfx(ofx);
  assert.equal(batch.entries[0].amount, 1500);
  assert.equal(batch.accounts[0].openingBalance, 10000);
});
