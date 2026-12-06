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
import { ukIncomeTaxEstimate } from '../src/shared/ukTaxYears.ts';
import { buildGstr1 } from '../src/shared/gstr1.ts';
import { inGstDue, zaVatDue } from '../src/shared/dueDates.ts';
import { publicHolidays } from '../src/shared/holidays.ts';
import { backupsToPrune } from '../backend/db.ts';
import { parseAmount } from '../src/lib/import/parse.ts';
import { postDepreciation, saveAsset, sellAsset } from '../backend/assets.ts';
import { balanceSheet } from '../backend/ledger.ts';
import type { AssetIn } from '../src/shared/depreciation.ts';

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

// ---- the "worth a ticket" items ------------------------------------------------

test('UK personal allowance tapers away between £100,000 and £125,140', () => {
  assert.equal(ukIncomeTaxEstimate(5_000_000, 2026).incomeTax, 748_600, '£50,000: £7,486');
  assert.equal(ukIncomeTaxEstimate(10_000_000, 2026).incomeTax, 2_743_200, '£100,000: no taper yet');
  // £125,140: no allowance left: £37,700 at 20% + £87,440 at 40% = £42,516.
  assert.equal(ukIncomeTaxEstimate(12_514_000, 2026).incomeTax, 4_251_600);
  // £150,000: + £24,860 at 45%.
  assert.equal(ukIncomeTaxEstimate(15_000_000, 2026).incomeTax, 4_251_600 + 1_118_700);
});

test('UK main pool: a sale comes off the pool, it is not settled on its own', () => {
  const limits = () => ({ writeOff: 100_000 });
  const a1: AssetIn = { id: 1, name: 'Van', bought: '2024-06-01', cost: 2_000_000, businessPct: 100, method: 'uk-main' };
  const a2: AssetIn = { id: 2, name: 'Lathe', bought: '2024-06-01', cost: 1_000_000, businessPct: 100, method: 'uk-main', sold: '2025-07-01', proceeds: 300_000 };
  const total = (rows: ReturnType<typeof depreciationYear>, k: 'depreciation' | 'closing') => rows.reduce((t, r) => t + r[k], 0);
  const y25 = depreciationYear('GB', [a1, a2], 2025, '04-06', limits);
  assert.equal(total(y25, 'depreciation'), 540_000, '18% of £30,000');
  // 2025/26: £24,600 − £3,000 sale = £21,600, at 18%; no balancing allowance on the lathe.
  const y26 = depreciationYear('GB', [a1, a2], 2026, '04-06', limits);
  assert.equal(total(y26, 'depreciation'), 388_800);
  assert.equal(total(y26, 'closing'), 1_771_200);
  assert.equal(y26.find((r) => r.id === 2)!.disposal!.adjustment, 0);
  // 2026/27: the pool, the lathe's share included, carries on at 14%.
  const y27 = depreciationYear('GB', [a1, a2], 2027, '04-06', limits);
  assert.equal(total(y27, 'depreciation'), Math.round(1_771_200 * 0.14));
  assert.equal(y27.length, 2, 'the sold lathe still holds part of the pool');

  // An AIA asset is in the pool at nil: its sale comes off the pool…
  const a3: AssetIn = { id: 3, name: 'Laptop', bought: '2024-06-01', cost: 500_000, businessPct: 100, method: 'aia', sold: '2025-07-01', proceeds: 400_000 };
  const withVan = depreciationYear('GB', [a1, a3], 2026, '04-06', limits);
  assert.equal(withVan.find((r) => r.id === 3)!.disposal!.adjustment, 0);
  assert.equal(total(withVan, 'depreciation'), Math.round((1_640_000 - 400_000) * 0.18));
  // …and with nothing else in it, the pool goes negative: a balancing charge.
  const alone = depreciationYear('GB', [a3], 2026, '04-06', limits);
  assert.equal(alone[0].disposal!.adjustment, 400_000);
  // Small pools: £1,000 or less is written off.
  const small = depreciationYear('GB', [{ ...a1, cost: 100_000 }], 2025, '04-06', limits);
  assert.equal(small[0].depreciation, 100_000);
});

test('CCA classes: recapture, terminal loss only when the class is empty, half-year on net additions', () => {
  const limits = () => ({ writeOff: 50_000 });
  const b1: AssetIn = { id: 1, name: 'Desk', bought: '2024-03-01', cost: 1_000_000, businessPct: 100, method: 'cca8' };
  const b2: AssetIn = { id: 2, name: 'Saw', bought: '2024-03-01', cost: 500_000, businessPct: 100, method: 'cca8', sold: '2025-05-01', proceeds: 200_000 };
  const total = (rows: ReturnType<typeof depreciationYear>, k: 'depreciation' | 'closing') => rows.reduce((t, r) => t + r[k], 0);
  assert.equal(total(depreciationYear('CA', [b1, b2], 2024, '01-01', limits), 'depreciation'), 150_000);
  const y25 = depreciationYear('CA', [b1, b2], 2025, '01-01', limits);
  assert.equal(total(y25, 'depreciation'), 230_000, '20% of $13,500 − $2,000');
  assert.equal(y25.find((r) => r.id === 2)!.disposal!.adjustment, 0, 'the desk is still in class 8');
  // Alone in its class: a terminal loss of what's left.
  assert.equal(depreciationYear('CA', [b2], 2025, '01-01', limits)[0].disposal!.adjustment, -250_000);
  // Sold for more than the class holds (capped at cost): recapture.
  assert.equal(depreciationYear('CA', [{ ...b2, proceeds: 600_000 }], 2025, '01-01', limits)[0].disposal!.adjustment, 50_000);
});

test('a pooled sale posts a balanced journal (UK and CA)', async () => {
  for (const [country, ys, method, years] of [['GB', '04-06', 'uk-main', [2025, 2026]], ['CA', '01-01', 'cca8', [2024, 2025]]] as const) {
    const b = await makeBooks({ name: `Pool ${country}`, country, fiscalYearStart: ys, taxEnabled: false });
    b.run(() => {
      const { db } = getBooks();
      const bank = one<{ id: number }>(db, "SELECT id FROM accounts WHERE kind = 'bank' ORDER BY id LIMIT 1")!.id;
      saveAsset({ name: 'Keep', bought: '2024-06-01', cost: 2_000_000, method } as any);
      const sold = saveAsset({ name: 'Sell', bought: '2024-06-01', cost: 1_000_000, method } as any);
      postDepreciation(years[0]);
      sellAsset({ id: sold, date: '2025-07-01', amount: 300_000, accountId: bank });
      postDepreciation(years[1]);
      assert.equal(one<{ t: number }>(db, 'SELECT COALESCE(SUM(amount), 0) AS t FROM journal_lines')!.t, 0, country);
      const bs = balanceSheet({ asOf: '2026-12-31', yearStart: country === 'GB' ? '2026-04-06' : '2026-01-01' });
      assert.equal(bs.totals.assets, bs.totals.liabilities + bs.totals.equity, country);
      // No loss on sale was posted: the sale only came off the pool.
      assert.equal(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM journal_lines WHERE memo LIKE '%loss%'")!.n, 0, country);
    });
    b.close();
  }
});

test('GSTR-1: nil-rated and exempt supplies go in Table 8, not at 0% in B2B/B2CS', () => {
  const line = (taxCode: string, taxable: number, tax = 0) => ({ hsn: '998391', qtyMilli: 1000, ratePpm: taxCode === 'GST' ? 180_000 : 0, taxable, tax, taxCode });
  const g = buildGstr1({
    gstin: '27AAAAA0000A1Z5', fp: '062026', homeState: '27',
    docs: [
      { docType: 'invoice', number: 'A1', date: '2026-06-02', total: 218_000, place: '27', customerGstin: null, customerName: 'Walk-in', exportMode: null,
        lines: [line('GST', 100_000, 18_000), line('EXE', 100_000)] },
      { docType: 'invoice', number: 'A2', date: '2026-06-03', total: 50_000, place: '29', customerGstin: '29BBBBB1111B1Z5', customerName: 'Co', exportMode: null,
        lines: [line('ZER', 50_000)] },
    ],
  });
  const nil = (g.json.nil as any).inv as any[];
  assert.deepEqual(nil.find((n) => n.sply_ty === 'INTRAB2C'), { sply_ty: 'INTRAB2C', nil_amt: 0, expt_amt: 1000, ngsup_amt: 0 });
  assert.deepEqual(nil.find((n) => n.sply_ty === 'INTRB2B'), { sply_ty: 'INTRB2B', nil_amt: 500, expt_amt: 0, ngsup_amt: 0 });
  assert.equal(g.json.b2b, undefined, 'the zero-rated invoice is not also a 0% B2B invoice');
  assert.deepEqual((g.json.b2cs as any[]).map((r) => r.rt), [18]);
  assert.ok(g.warnings.some((w) => w.includes('SEZ')));
});

test('due dates: ZA holidays, India QRMP by state, UK one-off bank holidays', () => {
  // March 2029: the 31st is a Saturday and the 30th Good Friday.
  assert.equal(zaVatDue('2029-02-28'), '2029-03-29');
  assert.ok(publicHolidays('ZA', 2026).has('2026-08-10'), "Women's Day on a Sunday: the Monday");
  assert.ok(!publicHolidays('ZA', 2026).has('2026-12-28'), 'a Saturday holiday is not moved');
  assert.equal(inGstDue('2026-04-01', '2026-06-30', '27'), '2026-07-22', 'Maharashtra');
  assert.equal(inGstDue('2026-04-01', '2026-06-30', '07'), '2026-07-24', 'Delhi');
  assert.equal(inGstDue('2026-04-01', '2026-06-30', null), '2026-07-22');
  assert.equal(inGstDue('2026-04-01', '2026-04-30', '07'), '2026-05-20', 'monthly is the 20th everywhere');
  const gb22 = publicHolidays('GB', 2022);
  for (const d of ['2022-06-02', '2022-06-03', '2022-09-19']) assert.ok(gb22.has(d), d);
  assert.ok(!gb22.has('2022-05-30'), 'Spring bank holiday moved to 2 June');
  assert.ok(publicHolidays('GB', 2023).has('2023-05-08'));
  assert.ok(publicHolidays('GB', 2020).has('2020-05-08') && !publicHolidays('GB', 2020).has('2020-05-04'));
});

test('pre-migration backups are pruned oldest first, not in name order', () => {
  const names = ['B.v10-2026-02-01_00-00-00.tally.bak', 'B.v9-2026-01-01_00-00-00.tally.bak', 'B.v31-2026-03-01_00-00-00.tally.bak', 'B.v31-2026-03-01_00-00-00-2.tally.bak'];
  assert.deepEqual(backupsToPrune(names, 'B', 2), ['B.v9-2026-01-01_00-00-00.tally.bak', 'B.v10-2026-02-01_00-00-00.tally.bak']);
});

test('a Unicode minus sign is a minus', () => {
  assert.equal(parseAmount('−12.50'), -1250);
  assert.equal(parseAmount('\u221212.50'), -1250);
  assert.equal(parseMoney('−12.50', 'AUD'), -1250);
});

test('v34 moves UK capital allowances to box 57 and asset gains to box 59', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-v34-'));
  const db = new Database(join(dir, 'Old.tally'));
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)');
  for (let i = 0; i < 33; i++) db.exec(migrations[i]);
  db.prepare("INSERT INTO meta (key, value) VALUES ('country', 'GB')").run();
  const add = (name: string, kind: string, line: string) =>
    db.prepare("INSERT INTO categories (name, kind, class, report_line) VALUES (?, ?, 'pnl', ?)").run(name, kind, line);
  add('Depreciation', 'expense', 'uk-depreciation');
  add('Gain on Assets Sold', 'income', 'uk-other-income');
  add('Other Income', 'income', 'uk-other-income');
  db.exec(migrations[33]);
  const line = (name: string) => (db.prepare('SELECT report_line FROM categories WHERE name = ?').all(name) as any[])[0].report_line;
  assert.equal(line('Depreciation'), 'uk-capital-allowances');
  assert.equal(line('Gain on Assets Sold'), 'uk-balancing-charge');
  assert.equal(line('Other Income'), 'uk-other-income');
  db.close();
});
