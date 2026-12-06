// Fixes from the phase-1-fixes branch review: currency digits outside the importer,
// Canadian provincial tax settlements, and 2026 rates.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'tjs:sqlite';
import { makeBooks } from './support/books.ts';
import { parseMoney } from '../src/lib/money.ts';
import { amountOf } from '../backend/search.ts';
import { depreciationYear } from '../src/shared/depreciation.ts';
import { caDefaultQuickRatePpm, caTaxYear } from '../src/shared/caTaxYears.ts';
import { ukTaxYear } from '../src/shared/ukTaxYears.ts';
import { saveEntry } from '../backend/entries.ts';
import { trialBalance } from '../backend/ledger.ts';
import { updateSettings } from '../backend/settings.ts';
import { getBooks, one } from '../backend/db.ts';
import { migrations } from '../backend/schema.ts';
import { INDIRECT_TAX_KEY, PROVINCIAL_TAX_KEY } from '../src/shared/tax.ts';

test('typed amounts follow the currency’s decimal places', () => {
  assert.equal(parseMoney('1500', 'JPY'), 1500);
  assert.equal(parseMoney('¥1,500', 'JPY'), 1500);
  assert.equal(parseMoney('1500.00', 'JPY'), 1500, 'a bank-style .00 is still yen');
  assert.equal(parseMoney('1500.5', 'JPY'), null, 'no half yen, rather than ¥15,005');
  assert.equal(parseMoney('12.345', 'KWD'), 12345);
  assert.equal(parseMoney('1,234,567', 'KWD'), 1234567000, 'repeated separators are thousands');
  assert.equal(parseMoney('12.5', 'AUD'), 1250);
  assert.equal(parseMoney('1.234,56', 'EUR'), 123456);
});

test('search by amount uses the books’ decimal places', () => {
  assert.equal(amountOf('1500', 0), 1500);
  assert.equal(amountOf('¥1,500', 0), 1500);
  assert.equal(amountOf('1500.5', 0), null);
  assert.equal(amountOf('$1,234.50', 2), 123450);
  assert.equal(amountOf('12.345', 3), 12345);
  assert.equal(amountOf('12.345', 2), null);
  assert.equal(amountOf('rent', 2), null);
});

test('UK main pool: 18% to 2025/26, 14% from 2026/27', () => {
  assert.equal(ukTaxYear(2026).rules.mainPoolWdaPct, 18);
  assert.equal(ukTaxYear(2027).rules.mainPoolWdaPct, 14);
  const run = (year: number) => depreciationYear('GB', [
    { id: 1, name: 'Van', bought: '2025-06-01', cost: 1_000_000, businessPct: 100, method: 'uk-main' },
  ], year, '04-06', () => ({ writeOff: 100_000 }))[0];
  assert.equal(run(2026).depreciation, 180_000);
  assert.equal(run(2027).depreciation, Math.round(820_000 * 0.14));
});

test('Canada 2026 per-km rates and Quick Method defaults (RC4058)', () => {
  assert.deepEqual([caTaxYear(2025).rules.kmFirst, caTaxYear(2025).rules.kmAfter], [720, 660]);
  assert.deepEqual([caTaxYear(2026).rules.kmFirst, caTaxYear(2026).rules.kmAfter], [730, 670]);
  assert.equal(caDefaultQuickRatePpm('ON'), 88_000);
  assert.equal(caDefaultQuickRatePpm('NB'), 100_000);
  assert.equal(caDefaultQuickRatePpm('PE'), 100_000);
  assert.equal(caDefaultQuickRatePpm('NS'), 94_000);
  assert.equal(caDefaultQuickRatePpm('AB'), 36_000);
});

test('provincial tax payments clear the provincial account by flag, not by name', async () => {
  const b = await makeBooks({ name: 'Vancouver', country: 'CA', fiscalYearStart: '01-01', taxEnabled: true });
  b.run(() => {
    updateSettings({ homeState: 'BC', provTaxEnabled: true });
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const cat = (name: string, reportLine: string | null) =>
      one<{ id: number }>(db, "INSERT INTO categories (name, kind, class, report_line) VALUES (?, 'expense', 'tax', ?) RETURNING id", name, reportLine)!.id;
    const prov = cat('Provincial Tax Payment', PROVINCIAL_TAX_KEY);
    const gst = cat('Remittance to CRA', INDIRECT_TAX_KEY);
    const unflagged = cat('VAT deposit', null);
    saveEntry({ date: '2026-03-01', kind: 'expense', amount: 7_000, accountId: bank, categoryId: prov, taxCode: 'NTR' });
    saveEntry({ date: '2026-03-01', kind: 'expense', amount: 5_000, accountId: bank, categoryId: gst, taxCode: 'NTR' });
    saveEntry({ date: '2026-03-01', kind: 'expense', amount: 300, accountId: bank, categoryId: unflagged, taxCode: 'NTR' });
    const tb = trialBalance('2026-12-31');
    const row = (key: string) => tb.rows.find((r) => r.key === key);
    assert.equal(row('tax:provincial')?.debit, 7_000);
    assert.equal(row('gst')?.debit, 5_000);
    assert.equal(row(`cat:${unflagged}`)?.debit, 300, 'a name that looks like VAT is not guessed');
    assert.equal(tb.debit, tb.credit);
  });
  b.close();
});

test('v33 marks PST/QST/RST and HST payment categories', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-v33-'));
  const db = new Database(join(dir, 'Old.tally'));
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)');
  for (let i = 0; i < 32; i++) db.exec(migrations[i]);
  db.prepare("INSERT INTO meta (key, value) VALUES ('country', 'CA')").run();
  const add = (name: string, line: string | null = null) =>
    db.prepare("INSERT INTO categories (name, kind, class, report_line) VALUES (?, 'expense', 'tax', ?)").run(name, line);
  add('PST Payment');
  add('GST/QST remittance', INDIRECT_TAX_KEY);
  add('HST Payment');
  add('Instalments (first)');
  db.exec(migrations[32]);
  const line = (name: string) => (db.prepare('SELECT report_line FROM categories WHERE name = ?').all(name) as any[])[0].report_line;
  assert.equal(line('PST Payment'), PROVINCIAL_TAX_KEY);
  assert.equal(line('GST/QST remittance'), PROVINCIAL_TAX_KEY);
  assert.equal(line('HST Payment'), INDIRECT_TAX_KEY);
  assert.equal(line('Instalments (first)'), null, '"inst" isn\'t "rst" as a word');
  db.close();
});
