// Tests for 3.3 (category claimable tax %), 3.4 (FY invoice numbering tokens &
// annual resets), 4.6.2 (AU small business pool disposals), 4.6.3 (AU BAS agent
// due dates), 4.4.1 (NZ odd/even GST cycles), and 4.4.2 (NZ Investment Boost
// 20% and 6-monthly provisional tax dates).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBooks } from './support/books.ts';
import { getBooks, one } from '../backend/db.ts';
import { saveContact, saveEntry } from '../backend/entries.ts';
import { getInvoice, saveInvoice, suggestNumber } from '../backend/invoices.ts';
import { postDepreciation, saveAsset, sellAsset } from '../backend/assets.ts';
import { balanceSheet } from '../backend/ledger.ts';
import { caGstReport, profitAndLoss } from '../backend/reports.ts';
import { paygInstalments, provisionalTax } from '../backend/auNzTax.ts';
import { getSettings, updateSettings } from '../backend/settings.ts';
import { booksTaxPeriods } from '../src/lib/periods.ts';
import { depreciationYear, type AssetIn } from '../src/shared/depreciation.ts';
import { basDue, nzGstAnchor, paygDue, provisionalDue } from '../src/shared/dueDates.ts';
import { formatDocNumber, resolvePrefix } from '../src/shared/numbering.ts';

// ---- 3.3: Claimable input tax percentage on expense categories ----------------

test('Canadian Meals & Entertainment automatically claims 50% ITC on entries and bills', async () => {
  const b = await makeBooks({ name: 'Montreal Co', country: 'CA', fiscalYearStart: '01-01', taxEnabled: true });
  b.run(() => {
    updateSettings({ homeState: 'ON' }); // 13% HST
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'INSERT INTO accounts (name, kind, opening_date) VALUES (?, ?, ?) RETURNING id', 'Bank', 'bank', '2026-01-01')!.id;
    const meals = one<{ id: number; itc_pct: number }>(db, "SELECT id, itc_pct FROM categories WHERE name = 'Meals & Entertainment'")!;
    assert.equal(meals.itc_pct, 50);

    // Direct expense: $113.00 inc 13% HST -> full HST is $13.00 -> 50% claimable ITC = $6.50, expense = $106.50
    const entryId = saveEntry({ date: '2026-06-10', kind: 'expense', amount: 11_300, accountId: bank, categoryId: meals.id });
    assert.equal(one<{ tax_amount: number }>(db, 'SELECT tax_amount FROM entries WHERE id = ?', entryId)!.tax_amount, 650);

    // Explicit override still wins
    const overrideId = saveEntry({ date: '2026-06-11', kind: 'expense', amount: 11_300, accountId: bank, categoryId: meals.id, taxAmount: 1_300 });
    assert.equal(one<{ tax_amount: number }>(db, 'SELECT tax_amount FROM entries WHERE id = ?', overrideId)!.tax_amount, 1_300);

    // Supplier bill: $100 ex 13% HST = $113 gross -> $6.50 claimable tax, $106.50 net expense
    const vendor = saveContact({ kind: 'vendor', name: 'Bistro Ltd' });
    const billId = saveInvoice({
      docType: 'bill',
      contactId: vendor,
      issueDate: '2026-06-12',
      dueDate: '2026-07-12',
      pricesIncludeTax: false,
      status: 'sent',
      lines: [{ description: 'Client lunch', qtyMilli: 1000, unitPrice: 10_000, categoryId: meals.id, taxCode: 'GST' }],
    });
    const bill = getInvoice(billId);
    assert.equal(bill.total, 11_300);
    assert.equal(bill.tax, 650);
    assert.equal(bill.net, 10_650);

    // GST/HST Line 106 = 650 + 1300 + 650 = 2600; Balance sheet balances cleanly
    assert.equal(caGstReport({ from: '2026-06-01', to: '2026-06-30' }).figures['106'], 2_600);
    const bs = balanceSheet({ asOf: '2026-06-30', yearStart: '2026-01-01' });
    assert.equal(bs.totals.assets, bs.totals.liabilities + bs.totals.equity);
    const pl = profitAndLoss({ from: '2026-06-01', to: '2026-06-30', basis: 'accrual' });
    // Expense = 10_650 (entry1) + 10_000 (override) + 10_650 (bill) = 31_300
    assert.equal(pl.totals.expense, 31_300);
  });
  b.close();
});

// ---- 3.4: Financial-year invoice numbering tokens and annual resets -----------

test('numbering tokens resolve calendar and financial years and reset per year when enabled', async () => {
  assert.equal(resolvePrefix('INV-{YYYY}-', '2026-05-10', '01-01'), 'INV-2026-');
  assert.equal(resolvePrefix('{YY}/', '2026-05-10', '01-01'), '26/');
  assert.equal(resolvePrefix('INV/{FY}/', '2026-03-31', '04-01'), 'INV/25-26/');
  assert.equal(resolvePrefix('INV/{FY}/', '2026-04-01', '04-01'), 'INV/26-27/');
  assert.equal(resolvePrefix('FY{FY4}-', '2026-07-15', '07-01'), 'FY2027-');
  assert.equal(formatDocNumber('INV/{FY}/', 1, '2026-04-01', '04-01'), 'INV/26-27/0001');

  // India Rule 46: <= 16 chars, resets each April-March FY
  const b = await makeBooks({ name: 'Delhi Studio', country: 'IN', fiscalYearStart: '04-01', taxEnabled: true, taxRatePpm: 180_000 });
  b.run(() => {
    updateSettings({ homeState: '27', invoicePrefix: '{FY}/', resetNumberingYearly: true });
    const { db } = getBooks();
    const sales = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Sales'")!.id;
    const cust = saveContact({ kind: 'customer', name: 'Mumbai Corp', state: '27' });

    const inv = (date: string) =>
      getInvoice(saveInvoice({
        contactId: cust,
        issueDate: date,
        dueDate: date,
        pricesIncludeTax: false,
        status: 'sent',
        lines: [{ description: 'Work', qtyMilli: 1000, unitPrice: 100_000, categoryId: sales, taxCode: 'GST' }],
      }));

    assert.equal(inv('2026-03-20').number, '25-26/0001');
    assert.equal(inv('2026-03-25').number, '25-26/0002');
    // New financial year starts back at 0001
    assert.equal(suggestNumber('invoice', null, '2026-04-01'), '26-27/0001');
    assert.equal(inv('2026-04-05').number, '26-27/0001');
    // Backdating an invoice into 25-26 picks up at 0003 without touching 26-27!
    assert.equal(inv('2026-03-28').number, '25-26/0003');
    assert.equal(inv('2026-04-10').number, '26-27/0002');
  });
  b.close();
});

// ---- 4.6.2: AU small business pool disposals ----------------------------------

test('AU small business pool disposal reduces pool balance and only creates gain if pool goes negative', async () => {
  const limits = () => ({ writeOff: 2_000_000 });
  const a1: AssetIn = { id: 1, name: 'Ute', bought: '2024-08-01', cost: 4_000_000, businessPct: 100, method: 'pool' };
  const a2: AssetIn = { id: 2, name: 'Trailer', bought: '2024-08-01', cost: 2_500_000, businessPct: 100, method: 'pool', sold: '2025-11-01', proceeds: 1_000_000 };
  // Year 2025: 15% on both -> a1 closing = 3_400_000, a2 closing = 2_125_000 -> pool opening for 2026 = 5_525_000.
  // Year 2026: a2 sold for 1_000_000 -> adjustedPool = 4_525_000 (>= 2_000_000 writeOff).
  // Normal 30% depreciation on opening = 1_657_500 (a1: 1_020_000, a2: 637_500).
  // Closing pool = 4_525_000 - 1_657_500 = 2_867_500. No standalone balancing loss!
  const y2026 = depreciationYear('AU', [a1, a2], 2026, '07-01', limits);
  const r2 = y2026.find((r) => r.id === 2)!;
  assert.equal(r2.disposal?.adjustment, 0);
  assert.equal(r2.disposal?.claimed, 0);
  assert.equal(y2026.reduce((s, r) => s + r.depreciation, 0), 1_657_500);
  assert.equal(y2026.reduce((s, r) => s + r.closing, 0), 2_867_500);

  // If proceeds push the remaining pool below $20,000, the entire remaining pool writes off.
  const a2BigSale: AssetIn = { ...a2, proceeds: 4_000_000 }; // adjustedPool = 5_525_000 - 4_000_000 = 1_525_000 < 2_000_000
  const yLow = depreciationYear('AU', [a1, a2BigSale], 2026, '07-01', limits);
  assert.equal(yLow.reduce((s, r) => s + r.depreciation, 0), 1_525_000);
  assert.equal(yLow.reduce((s, r) => s + r.closing, 0), 0);
  assert.equal(yLow.find((r) => r.id === 2)!.disposal?.adjustment, 0);

  // If proceeds exceed the entire pool, closing = 0, depreciation = 0, excess is assessable income!
  const a2NegPool: AssetIn = { ...a2, proceeds: 6_000_000 }; // adjustedPool = 5_525_000 - 6_000_000 = -475_000
  const yNeg = depreciationYear('AU', [a1, a2NegPool], 2026, '07-01', limits);
  assert.equal(yNeg.reduce((s, r) => s + r.depreciation, 0), 0);
  assert.equal(yNeg.reduce((s, r) => s + r.closing, 0), 0);
  assert.equal(yNeg.find((r) => r.id === 2)!.disposal?.adjustment, 475_000);

  // End-to-end journal check: posting a pool disposal balances to zero with no fake loss on sale.
  const b = await makeBooks({ name: 'Aussie Tradie', country: 'AU', fiscalYearStart: '07-01', taxEnabled: false });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, "SELECT id FROM accounts WHERE kind = 'bank' ORDER BY id LIMIT 1")!.id;
    saveAsset({ name: 'Ute', bought: '2024-08-01', cost: 4_000_000, method: 'pool' });
    const id2 = saveAsset({ name: 'Trailer', bought: '2024-08-01', cost: 2_500_000, method: 'pool' });
    postDepreciation(2025);
    sellAsset({ id: id2, date: '2025-11-01', amount: 1_000_000, accountId: bank });
    postDepreciation(2026);
    assert.equal(one<{ t: number }>(db, 'SELECT COALESCE(SUM(amount), 0) AS t FROM journal_lines')!.t, 0);
    const bs = balanceSheet({ asOf: '2026-06-30', yearStart: '2025-07-01' });
    assert.equal(bs.totals.assets, bs.totals.liabilities + bs.totals.equity);
  });
  b.close();
});

// ---- 4.6.3: AU tax/BAS agent due dates ----------------------------------------

test('AU BAS agent lodgment gives +4 weeks on Q1, Q3, Q4 and stays compatible with basOnline', async () => {
  // Q1 (Jul-Sep 2025): standard 28 Oct, online 11 Nov, agent 25 Nov
  assert.equal(basDue('2025-07-01', '2025-09-30', 'standard'), '2025-10-28');
  assert.equal(basDue('2025-07-01', '2025-09-30', 'online'), '2025-11-11');
  assert.equal(basDue('2025-07-01', '2025-09-30', 'agent'), '2025-11-25');
  // Q2 (Oct-Dec 2025): always 28 Feb (2026-02-28 is Saturday -> 2026-03-02)
  assert.equal(basDue('2025-10-01', '2025-12-31', 'agent'), '2026-03-02');
  // Q3 (Jan-Mar 2026): standard 28 Apr, online 12 May, agent 26 May
  assert.equal(basDue('2026-01-01', '2026-03-31', 'agent'), '2026-05-26');
  // Q4 (Apr-Jun 2026): standard 28 Jul, online 11 Aug, agent 25 Aug
  assert.equal(basDue('2026-04-01', '2026-06-30', 'agent'), '2026-08-25');
  assert.deepEqual(paygDue(2026, 'agent'), ['2025-11-25', '2026-03-02', '2026-05-26', '2026-08-25']);

  const b = await makeBooks({ name: 'Sydney Co', country: 'AU', fiscalYearStart: '07-01', taxEnabled: true });
  b.run(() => {
    updateSettings({ basOnline: true });
    assert.equal(getSettings().basLodgment, 'online');
    updateSettings({ basLodgment: 'agent' });
    assert.equal(getSettings().basLodgment, 'agent');
    const payg = paygInstalments({ year: 2026, today: '2026-01-15' }, () => ({ income: 0, net: 0 }));
    assert.equal(payg.quarters[0].due, '2025-11-25');
  });
  b.close();
});

// ---- 4.4.1 & 4.4.2: NZ odd/even GST cycle, Investment Boost 20%, 6-monthly provisional tax

test('NZ odd/even two-monthly GST cycle shifts period ends without changing financial year', () => {
  assert.equal(nzGstAnchor('04-01', 'odd', 'two-monthly'), '04-01');
  assert.equal(nzGstAnchor('04-01', 'even', 'two-monthly'), '03-01');
  const odd = booksTaxPeriods({ country: 'NZ', taxPeriod: 'two-monthly', fiscalYearStart: '04-01', vatQuarters: '01-01', gstCycle: 'odd' }, 2, new Date(2026, 4, 15));
  assert.equal(odd[0].from, '2026-04-01');
  assert.equal(odd[0].to, '2026-05-31');
  const even = booksTaxPeriods({ country: 'NZ', taxPeriod: 'two-monthly', fiscalYearStart: '04-01', vatQuarters: '01-01', gstCycle: 'even' }, 2, new Date(2026, 4, 15));
  assert.equal(even[0].from, '2026-05-01');
  assert.equal(even[0].to, '2026-06-30');
});

test('NZ 20% Investment Boost and 6-monthly provisional tax dates', async () => {
  const limits = () => ({ writeOff: 100_000 });
  // New asset bought 1 June 2025 ($10,000, 50% DV, 10 months to 31 Mar 2026):
  // Boost = 20% = $2,000; remaining 80% = $8,000; normal DV = $8,000 * 50% * 10/12 = $3,333.33 -> total year 1 = $5,333.33
  const newMachine: AssetIn = { id: 1, name: 'CNC Router', bought: '2025-06-01', cost: 1_000_000, businessPct: 100, method: 'dv', ratePct: 50, isNewAsset: true };
  const [y1] = depreciationYear('NZ', [newMachine], 2026, '04-01', limits);
  assert.equal(y1.depreciation, 200_000 + Math.round(800_000 * 0.5 * (10 / 12)));
  assert.equal(y1.closing, 1_000_000 - y1.depreciation);
  // Year 2 DV runs on closing balance (no second boost!)
  const [y2] = depreciationYear('NZ', [newMachine], 2027, '04-01', limits);
  assert.equal(y2.depreciation, Math.round(y1.closing * 0.5));

  // Second-hand asset (isNewAsset: false) does NOT get Investment Boost
  const usedMachine: AssetIn = { ...newMachine, isNewAsset: false };
  const [y1Used] = depreciationYear('NZ', [usedMachine], 2026, '04-01', limits);
  assert.equal(y1Used.depreciation, Math.round(1_000_000 * 0.5 * (10 / 12)));

  // Asset bought before 22 May 2025 does NOT get Investment Boost even if flagged new
  const earlyMachine: AssetIn = { ...newMachine, bought: '2025-05-15' };
  const [y1Early] = depreciationYear('NZ', [earlyMachine], 2026, '04-01', limits);
  assert.equal(y1Early.depreciation, Math.round(1_000_000 * 0.5 * (11 / 12)));

  // 6-monthly provisional tax dates: 28 Oct and 7 May
  assert.deepEqual(provisionalDue(2026, true), ['2025-10-28', '2026-05-07']);
  assert.deepEqual(provisionalDue(2026, false), ['2025-08-28', '2026-01-15', '2026-05-07']);

  const b = await makeBooks({ name: 'Wellington Studio', country: 'NZ', fiscalYearStart: '04-01', taxEnabled: true });
  b.run(() => {
    updateSettings({ taxPeriod: 'six-monthly' });
    const r = provisionalTax({ year: 2026, today: '2025-10-01' }, () => ({ income: 10_000_000, net: 8_000_000 }));
    assert.equal(r.installments.length, 2);
    assert.equal(r.installments[0].due, '2025-10-28');
    assert.equal(r.installments[1].due, '2026-05-07');
  });
  b.close();
});
