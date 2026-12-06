// Phase 2 & 3 tests: unified deadlines & thresholds (2.3), Generic / Other
// country profile (2.6), foreign-currency bills (3.1), and B2B contact tax IDs (3.2).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBooks } from './support/books.ts';
import { getBooks, one } from '../backend/db.ts';
import { listContacts, saveContact, saveEntry } from '../backend/entries.ts';
import { deletePayment, getInvoice, recordPayment, saveInvoice } from '../backend/invoices.ts';
import { balanceSheet } from '../backend/ledger.ts';
import { allDeadlines, taxThreshold } from '../backend/deadlines.ts';
import { profitAndLoss, saveTaxReturn, taxReturnReport } from '../backend/reports.ts';
import { getSettings, updateSettings } from '../backend/settings.ts';
import { caGstDue, inGstDue, taxReturnDue, ukVatDue } from '../src/shared/dueDates.ts';
import { distanceUnit } from '../src/shared/carRates.ts';

// ---- 2.3: due dates, deadlines, and registration thresholds -------------------

test('UK, Canada and India tax return due dates', () => {
  // UK: 1 calendar month + 7 days after period end
  assert.equal(ukVatDue('2026-03-31'), '2026-05-07');
  assert.equal(ukVatDue('2026-06-30'), '2026-08-07');
  assert.equal(ukVatDue('2026-12-31'), '2027-02-07');
  // Canada: 1 month after monthly/quarterly (bumped past weekend); June 15 for annual sole proprietor
  assert.equal(caGstDue('2026-01-01', '2026-03-31'), '2026-04-30');
  assert.equal(caGstDue('2026-01-01', '2026-01-31'), '2026-03-02');
  assert.equal(caGstDue('2026-01-01', '2026-12-31'), '2027-06-15');
  // India: GSTR-3B 20th of next month (monthly), 22nd of next month (quarterly QRMP)
  assert.equal(inGstDue('2026-04-01', '2026-04-30'), '2026-05-20');
  assert.equal(inGstDue('2026-04-01', '2026-06-30'), '2026-07-22');
  // Dispatcher
  assert.equal(taxReturnDue('GB', '2026-01-01', '2026-03-31'), '2026-05-07');
  assert.equal(taxReturnDue('CA', '2026-01-01', '2026-03-31'), '2026-04-30');
  assert.equal(taxReturnDue('IN', '2026-04-01', '2026-04-30'), '2026-05-20');
  assert.equal(taxReturnDue('US', '2026-01-01', '2026-03-31'), null);
  assert.equal(taxReturnDue('OTHER', '2026-01-01', '2026-03-31'), null);
  // UK distance unit is miles
  assert.equal(distanceUnit('GB'), 'mi');
  assert.equal(distanceUnit('US'), 'mi');
  assert.equal(distanceUnit('AU'), 'km');
});

test('UK deadlines surface upcoming VAT return and threshold warns near £90,000', async () => {
  const b = await makeBooks({ name: 'London Studio', country: 'GB', fiscalYearStart: '04-06', taxEnabled: true });
  b.run(() => {
    // Default UK VAT quarters are '01-01' (Jan-Mar ends 31 Mar, due 7 May).
    const due = allDeadlines(
      { today: '2026-04-15' },
      { profit: () => ({ income: 0, net: 0 }), scheduleCNet: () => 0 },
    );
    assert.ok(due.some((d) => d.key === 'return-2026-01-01' && d.due === '2026-05-07'), JSON.stringify(due));

    // Turn VAT off and test £90k threshold (9_000_000 pence)
    updateSettings({ taxEnabled: false });
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'INSERT INTO accounts (name, kind, opening_date) VALUES (?, ?, ?) RETURNING id', 'Bank', 'bank', '2025-01-01')!.id;
    const sales = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Sales'")!.id;
    saveEntry({ date: '2026-01-15', kind: 'income', amount: 7_500_000, accountId: bank, categoryId: sales });
    const tNear = taxThreshold({ today: '2026-06-01' });
    assert.ok(tNear);
    assert.equal(tNear.threshold, 9_000_000);
    assert.equal(tNear.taxName, 'VAT');
    assert.equal(tNear.level, 'near');
    saveEntry({ date: '2026-03-15', kind: 'income', amount: 2_000_000, accountId: bank, categoryId: sales });
    const tOver = taxThreshold({ today: '2026-06-01' });
    assert.equal(tOver?.level, 'over');
  });
  b.close();
});

test('Canada 4-quarter GST/HST threshold warns at $30,000', async () => {
  const b = await makeBooks({ name: 'Toronto Co', country: 'CA', fiscalYearStart: '01-01', taxEnabled: false });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'INSERT INTO accounts (name, kind, opening_date) VALUES (?, ?, ?) RETURNING id', 'Bank', 'bank', '2025-01-01')!.id;
    const sales = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Sales'")!.id;
    saveEntry({ date: '2025-11-15', kind: 'income', amount: 1_500_000, accountId: bank, categoryId: sales });
    saveEntry({ date: '2026-02-15', kind: 'income', amount: 1_600_000, accountId: bank, categoryId: sales });
    const t = taxThreshold({ today: '2026-05-15' });
    assert.ok(t);
    assert.equal(t.window, '4q');
    assert.equal(t.threshold, 3_000_000);
    assert.equal(t.turnover, 3_100_000);
    assert.equal(t.level, 'over');
  });
  b.close();
});

test('India GST threshold warns at Rs 20 lakh', async () => {
  const b = await makeBooks({ name: 'Bengaluru Studio', country: 'IN', fiscalYearStart: '04-01', taxEnabled: false });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'INSERT INTO accounts (name, kind, opening_date) VALUES (?, ?, ?) RETURNING id', 'Bank', 'bank', '2025-01-01')!.id;
    const sales = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Sales'")!.id;
    saveEntry({ date: '2026-01-10', kind: 'income', amount: 210_000_000, accountId: bank, categoryId: sales });
    const t = taxThreshold({ today: '2026-05-01' });
    assert.ok(t);
    assert.equal(t.threshold, 200_000_000);
    assert.equal(t.level, 'over');
  });
  b.close();
});

// ---- 2.6: Generic / Other country profile -------------------------------------

test('OTHER country books with custom currency, VAT name, tax summary, and balance sheet', async () => {
  const b = await makeBooks({
    name: 'Berlin Studio',
    country: 'OTHER',
    currency: 'EUR',
    fiscalYearStart: '01-01',
    taxEnabled: true,
    taxRatePpm: 190_000,
    taxName: 'MwSt',
    taxClaimable: true,
  });
  b.run(() => {
    const s = getSettings();
    assert.equal(s.country, 'OTHER');
    assert.equal(s.currency, 'EUR');
    assert.equal(s.taxName, 'MwSt');
    assert.equal(s.taxClaimable, true);
    assert.equal(s.taxRatePpm, 190_000);
    assert.equal(taxThreshold({ today: '2026-06-01' }), null);

    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'INSERT INTO accounts (name, kind, opening_date) VALUES (?, ?, ?) RETURNING id', 'Bank', 'bank', '2026-01-01')!.id;
    const sales = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Sales'")!.id;
    const office = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Office Supplies'")!.id;
    const taxPay = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'MwSt Payment'")!.id;

    // €1,190 inc 19% MwSt -> €1,000 net + €190 MwSt
    saveEntry({ date: '2026-02-10', kind: 'income', amount: 119_000, accountId: bank, categoryId: sales, taxCode: 'GST' });
    // €595 inc 19% MwSt -> €500 net + €95 MwSt
    saveEntry({ date: '2026-02-15', kind: 'expense', amount: 59_500, accountId: bank, categoryId: office, taxCode: 'GST' });
    // Zero-rated export sale €500
    saveEntry({ date: '2026-02-20', kind: 'income', amount: 50_000, accountId: bank, categoryId: sales, taxCode: 'ZER' });

    const rep = taxReturnReport({ from: '2026-01-01', to: '2026-03-31', basis: 'cash' });
    assert.equal(rep.kind, 'generic-tax');
    assert.equal(rep.figures.taxableSales, 100_000);
    assert.equal(rep.figures.nonTaxableSales, 50_000);
    assert.equal(rep.figures.salesTax, 19_000);
    assert.equal(rep.figures.purchases, 50_000);
    assert.equal(rep.figures.purchaseTax, 9_500);

    // Balance sheet uses custom tax name ('MwSt') and clears when paid
    const beforePay = balanceSheet({ asOf: '2026-03-31', yearStart: '2026-01-01' });
    const taxRow = beforePay.liabilities.flatMap((g) => g.items).find((i) => i.key === 'gst');
    assert.equal(taxRow?.name, 'MwSt');
    assert.equal(taxRow?.amount, 9_500);

    saveEntry({ date: '2026-04-10', kind: 'expense', amount: 9_500, accountId: bank, categoryId: taxPay });
    const afterPay = balanceSheet({ asOf: '2026-04-15', yearStart: '2026-01-01' });
    assert.equal(afterPay.liabilities.flatMap((g) => g.items).find((i) => i.key === 'gst'), undefined);

    // Lodging locks the period
    saveTaxReturn({ periodStart: '2026-01-01', periodEnd: '2026-03-31', basis: 'cash', inputs: {}, lodge: true });
    assert.equal(getSettings().lockDate, '2026-03-31');
  });
  b.close();
});

test('OTHER country books with non-claimable sales tax and 0-decimal JPY currency', async () => {
  const b = await makeBooks({
    name: 'Tokyo Shop',
    country: 'OTHER',
    currency: 'JPY',
    fiscalYearStart: '01-01',
    taxEnabled: true,
    taxRatePpm: 100_000,
    taxName: 'Sales Tax',
    taxClaimable: false,
  });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'INSERT INTO accounts (name, kind, opening_date) VALUES (?, ?, ?) RETURNING id', 'Bank', 'bank', '2026-01-01')!.id;
    const sales = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Sales'")!.id;
    const office = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Office Supplies'")!.id;

    // 11,000 JPY inc 10% -> 10,000 net + 1,000 tax
    saveEntry({ date: '2026-02-10', kind: 'income', amount: 11_000, accountId: bank, categoryId: sales, taxCode: 'TAX' });
    // Expense has no claimable purchase tax
    saveEntry({ date: '2026-02-12', kind: 'expense', amount: 5_500, accountId: bank, categoryId: office });

    const rep = taxReturnReport({ from: '2026-01-01', to: '2026-03-31', basis: 'cash' });
    assert.equal(rep.figures.salesTax, 1_000);
    assert.equal(rep.figures.purchaseTax, 0);
  });
  b.close();
});

// ---- 3.1: Foreign-currency bills with FX gain and loss ------------------------

test('foreign-currency bill records FX gain when paid cheaper and FX loss when paid dearer', async () => {
  const b = await makeBooks({ name: 'Sydney Co', country: 'AU', fiscalYearStart: '07-01', taxEnabled: true });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'INSERT INTO accounts (name, kind, opening_date) VALUES (?, ?, ?) RETURNING id', 'Bank', 'bank', '2025-07-01')!.id;
    const software = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Software & Subscriptions'")!.id;
    const vendor = saveContact({ kind: 'vendor', name: 'US Cloud Inc', country: 'US' });

    // Bill 1: USD 1,000 at 1 USD = 1.50 AUD -> AUD 1,500 carrying value
    const bill1Id = saveInvoice({
      docType: 'bill',
      contactId: vendor,
      issueDate: '2026-01-10',
      dueDate: '2026-02-10',
      pricesIncludeTax: false,
      currency: 'USD',
      fxRateMicro: 1_500_000,
      status: 'sent',
      lines: [{ description: 'Hosting', qtyMilli: 1000, unitPrice: 100_000, categoryId: software, taxCode: 'FRE' }],
    });
    const bill1 = getInvoice(bill1Id);
    assert.equal(bill1.currency, 'USD');
    assert.equal(bill1.fcTotal, 100_000);
    assert.equal(bill1.total, 150_000);

    // Pay USD 1,000 when AUD strengthened -> only AUD 1,450 left the bank -> AUD 50 exchange GAIN!
    const pay1 = recordPayment({
      invoiceId: bill1Id,
      date: '2026-01-25',
      amount: 100_000,
      received: 145_000,
      accountId: bank,
    });
    const bill1After = getInvoice(bill1Id);
    assert.equal(bill1After.balance, 0);
    assert.equal(bill1After.payments[0].amount, 150_000);
    assert.equal(bill1After.payments[0].fxGain, 5_000);

    // Bill 2: USD 1,000 at 1 USD = 1.50 AUD -> AUD 1,500 carrying value
    const bill2Id = saveInvoice({
      docType: 'bill',
      contactId: vendor,
      issueDate: '2026-02-01',
      dueDate: '2026-03-01',
      pricesIncludeTax: false,
      currency: 'USD',
      fxRateMicro: 1_500_000,
      status: 'sent',
      lines: [{ description: 'More Hosting', qtyMilli: 1000, unitPrice: 100_000, categoryId: software, taxCode: 'FRE' }],
    });
    // Pay USD 1,000 when AUD weakened -> AUD 1,580 left the bank -> AUD 80 exchange LOSS!
    const pay2 = recordPayment({
      invoiceId: bill2Id,
      date: '2026-02-15',
      amount: 100_000,
      received: 158_000,
      accountId: bank,
    });
    const bill2After = getInvoice(bill2Id);
    assert.equal(bill2After.balance, 0);
    assert.equal(bill2After.payments[0].fxGain, -8_000);

    // Check bank balance = -(1,450 + 1,580) = -3,030 AUD, AP = 0, Balance Sheet balances!
    const sheet = balanceSheet({ asOf: '2026-02-28', yearStart: '2025-07-01' });
    assert.equal(sheet.totals.assets, sheet.totals.liabilities + sheet.totals.equity);
    const bankItem = sheet.assets.concat(sheet.liabilities).flatMap((g) => g.items).find((i) => i.name === 'Bank');
    assert.equal(bankItem?.amount, -303_000);
    assert.equal(sheet.liabilities.flatMap((g) => g.items).find((i) => i.key === 'ap'), undefined);

    // Accrual P&L shows software expense 3,000, exchange gain 50, exchange loss 80 -> net -3,030
    const pnl = profitAndLoss({ from: '2025-07-01', to: '2026-06-30', basis: 'accrual' });
    assert.equal(pnl.totals.net, -303_000);

    // Deleting pay2 removes the FX loss entry and restores the bill balance
    deletePayment(pay2);
    assert.equal(getInvoice(bill2Id).balance, 150_000);
    assert.equal(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM entries WHERE fx_of = ?', pay2)!.n, 0);
    void pay1;
  });
  b.close();
});

// ---- 3.2: B2B contact tax IDs across countries --------------------------------

test('B2B contact tax IDs save and validate domestically across AU, NZ, GB, CA, and OTHER', async () => {
  // AU: customers can store and tidy an ABN, invalid ABN rejected
  const au = await makeBooks({ name: 'AU Co', country: 'AU', fiscalYearStart: '07-01', taxEnabled: true });
  au.run(() => {
    const id = saveContact({ kind: 'customer', name: 'Big Client Pty Ltd', tin: '51824753556' });
    assert.equal(listContacts().find((c) => c.id === id)?.tin, '51 824 753 556');
    assert.throws(() => saveContact({ kind: 'customer', name: 'Bad ABN', tin: '11111111111' }), /ABN/);
  });
  au.close();

  // GB: domestic VAT validated, foreign B2B VAT ID (e.g. German DE123456789) allowed
  const gb = await makeBooks({ name: 'UK Co', country: 'GB', fiscalYearStart: '04-06', taxEnabled: true });
  gb.run(() => {
    const ukCust = saveContact({ kind: 'customer', name: 'London Ltd', tin: 'GB 123 4567 89' });
    assert.equal(listContacts().find((c) => c.id === ukCust)?.tin, 'GB 123 4567 89');
    assert.throws(() => saveContact({ kind: 'customer', name: 'Bad UK', tin: 'NOT-A-VAT' }), /VAT/);
    const deCust = saveContact({ kind: 'customer', name: 'Berlin GmbH', country: 'DE', tin: 'DE123456789' });
    assert.equal(listContacts().find((c) => c.id === deCust)?.tin, 'DE123456789');
  });
  gb.close();

  // NZ: customer & vendor GST number validated with IRD check digit
  const nz = await makeBooks({ name: 'NZ Co', country: 'NZ', fiscalYearStart: '04-01', taxEnabled: true });
  nz.run(() => {
    const cust = saveContact({ kind: 'customer', name: 'Auckland Ltd', tin: '49-091-850' });
    assert.equal(listContacts().find((c) => c.id === cust)?.tin, '49-091-850');
    assert.throws(() => saveContact({ kind: 'vendor', name: 'Bad IRD', tin: '12-345-678' }), /GST number/);
  });
  nz.close();

  // CA: customer Business Number validated
  const ca = await makeBooks({ name: 'CA Co', country: 'CA', fiscalYearStart: '01-01', taxEnabled: true });
  ca.run(() => {
    const cust = saveContact({ kind: 'customer', name: 'Maple Inc', state: 'ON', tin: '123456789 RT 0001' });
    assert.equal(listContacts().find((c) => c.id === cust)?.tin, '123456789 RT 0001');
    assert.throws(() => saveContact({ kind: 'vendor', name: 'Bad BN', tin: '12345' }), /Business Number/);
  });
  ca.close();
});
