// Comprehensive tests for Phases 4 and 5:
// - AU 4.6.1 (ATO TPAR.C01 fixed-width file)
// - US 4.5.1-4.5.3 (IRIS 1099-NEC CSV, lockable us-sales-tax return, QBI & state tax)
// - UK 4.1.1-4.1.3 & 5.2 (reverse charge RC/RCS, MTD bridge CSV, SA103, AMAP 45p/25p, AIA/pools, SA deadlines)
// - India 4.3.1-4.3.4 (GSTR-1 JSON/tables, ITC head split & RCM, Rule 88A, Section 170, TDS, 44ADA)
// - 5.1 & Canada 4.2.1-4.2.3 (multi-component line_taxes for BC PST & QC QST, Quick Method, T2125, CCA, T4A)
// - 5.3 & 5.5 (document locales, SG Form F5, IE VAT3 + VIES, ZA VAT201 + IRP6, all non-AU in alpha)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBooks } from './support/books.ts';
import { getBooks, one } from '../backend/db.ts';
import { saveContact, saveEntry } from '../backend/entries.ts';
import { getInvoice, recordPayment, saveInvoice } from '../backend/invoices.ts';
import { postDepreciation, saveAsset } from '../backend/assets.ts';
import { balanceSheet, trialBalance } from '../backend/ledger.ts';
import {
  caGstReport,
  gstr1Report,
  ieVatReport,
  in44adaReport,
  inGstReport,
  inTdsReport,
  incomeReturnReport,
  reopenTaxReturn,
  saveTaxReturn,
  sgGstReport,
  t4aReport,
  taxReturnReport,
  ukVatReport,
  zaVatReport,
} from '../backend/reports.ts';
import { allDeadlines } from '../backend/deadlines.ts';
import { updateSettings } from '../backend/settings.ts';
import { setYearInputs } from '../backend/taxYear.ts';
import { saveTrip } from '../backend/trips.ts';
import { estimatedTax } from '../backend/usTax.ts';
import { provisionalTax } from '../backend/auNzTax.ts';
import { COUNTRY_STAGE } from '../src/shared/countries.ts';
import { buildTparFile } from '../src/shared/tparFile.ts';
import { buildIris1099Csv, inferTinType } from '../src/shared/iris1099.ts';
import { buildMtdVatBridgeCsv } from '../src/shared/mtdVat.ts';
import { classifySupply, euVatError } from '../src/shared/vat.ts';
import { ukIncomeTaxEstimate, ukSimplifiedWfh } from '../src/shared/ukTaxYears.ts';
import { carClaim } from '../src/shared/carRates.ts';
import { depreciationYear } from '../src/shared/depreciation.ts';
import { inItcSetOff, roundRupee } from '../src/shared/india.ts';
import { caGstDue, ieVatDue, sgGstDue, ukMtdItsaQuarters, ukVatPaymentDue, zaVatDue } from '../src/shared/dueDates.ts';
import { publicHolidays } from '../src/shared/holidays.ts';
import { nzAccLevyEstimate } from '../src/shared/nzTaxYears.ts';
import { sgUenError } from '../src/shared/sg.ts';
import { ieVatError } from '../src/shared/ie.ts';
import { zaVatError } from '../src/shared/za.ts';
import { formatMoney } from '../src/lib/money.ts';
import { formatDay } from '../src/lib/dates.ts';

const dummyHelpers = {
  profit: () => ({ income: 0, net: 0 }),
  scheduleCNet: () => 0,
};

// ---- Stage guarantee: all non-AU countries stay in alpha ---------------------

test('all existing and newly added non-AU countries stay in alpha stage', () => {
  assert.equal(COUNTRY_STAGE.AU, 'beta');
  assert.equal(COUNTRY_STAGE.OTHER, 'custom');
  for (const c of ['CA', 'GB', 'IE', 'IN', 'NZ', 'SG', 'US', 'ZA'] as const) {
    assert.equal(COUNTRY_STAGE[c], 'alpha', `${c} must remain alpha`);
  }
});

// ---- AU 4.6.1: TPAR.C01 fixed-width ATO file ---------------------------------

test('AU TPAR.C01 generates 996-byte CRLF records and flags missing payee ABN', () => {
  const res = buildTparFile({
    year: 2026,
    from: '2025-07-01',
    to: '2026-06-30',
    createdDate: '2026-08-01',
    payer: {
      abn: '51 824 753 556',
      name: 'Harbour & Pine Studio',
      address: '18 Example Ln\nSurry Hills NSW 2010',
      email: 'hello@example.com',
      phone: '02 9000 0000',
    },
    payees: [
      { name: 'Sam Rivera', legalName: 'Sam Rivera', abn: '51824753556', address: '1 Main St\nSydney NSW 2000', phone: null, email: null, gross: 110_000, gst: 10_000, withheld: 0 },
      { name: 'No ABN Co', legalName: null, abn: null, address: null, phone: null, email: null, gross: 50_000, gst: 0, withheld: 23_500 },
    ],
  });
  const lines = res.text.split('\r\n').filter(Boolean);
  assert.equal(lines.length, 7, '3 supplier + 1 payer + 2 payees + 1 file total');
  for (const line of lines) assert.equal(line.length, 996);
  assert.ok(res.text.endsWith('\r\n'));
  assert.ok(res.warnings.some((w) => /No ABN Co/.test(w)));
});

// ---- US 4.5.1-4.5.3: IRIS 1099-NEC, lockable sales tax return, QBI/state ----

test('US IRIS 1099-NEC CSV infers TIN type and builds clean rows', () => {
  assert.equal(inferTinType('12-3456789'), 'EIN');
  assert.equal(inferTinType('123-45-6789'), 'SSN');
  const res = buildIris1099Csv({
    year: 2026,
    payer: {
      name: 'Cedar & Finch Studio',
      tin: '12-3456789',
      address: '18 Example Ln\nPortland, OR 97209',
      phone: '503-555-0100',
    },
    payees: [
      { name: 'Sam Rivera', legalName: 'Samuel Rivera', tin: '98-7654321', address: '77 N Mississippi Ave\nPortland, OR 97227', state: 'OR', email: 'sam@example.com', paid: 450_000, needsForm: true },
    ],
    money: (c) => (c / 100).toFixed(2),
  });
  assert.equal(res.rows.length, 2, 'header + 1 payee');
  assert.ok(res.rows[1].includes('4500.00'));
  assert.equal(res.warnings.length, 0);
});

test('US sales tax return locks period on lodge, and 1040-ES supports QBI + state tax', async () => {
  const b = await makeBooks({ name: 'US Studio', country: 'US', fiscalYearStart: '01-01', taxEnabled: true, taxRatePpm: 88_750 });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const sales = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Sales'")!.id;
    saveEntry({ date: '2026-02-15', kind: 'income', amount: 108_875, accountId: bank, categoryId: sales, taxCode: 'TAX' });

    const rep = taxReturnReport({ from: '2026-01-01', to: '2026-03-31', basis: 'cash' });
    assert.equal(rep.kind, 'us-sales-tax');
    assert.equal(rep.figures.taxCollected, 8_875);

    saveTaxReturn({ periodStart: '2026-01-01', periodEnd: '2026-03-31', basis: 'cash', lodge: true });
    assert.throws(() => saveEntry({ date: '2026-02-20', kind: 'income', amount: 10_000, accountId: bank, categoryId: sales, taxCode: 'TAX' }), /locked/);
    const retId = one<{ id: number }>(db, 'SELECT id FROM tax_returns LIMIT 1')!.id;
    reopenTaxReturn(retId);

    // 1040-ES with QBI 20% + 5% state tax
    setYearInputs({ year: 2026, incomeTaxPct: 22, qbiDeduction: true, stateTaxPct: 5 });
    const est = estimatedTax({ year: 2026, today: '2026-12-31' }, () => 10_000_000);
    const taxableBase = est.profit - est.selfEmployment.halfDeduction;
    assert.equal(est.qbi, Math.round(taxableBase * 0.2), 'QBI 20% deduction calculated');
    assert.equal(est.stateTax, Math.round(taxableBase * 0.05), '5% state tax on net profit after half SE tax');
  });
  b.close();
});

// ---- UK 4.1 & 5.2: Reverse charge, MTD bridge CSV, SA103, mileage, AIA ------

test('UK reverse charge (RC), MTD bridge CSV, SA103, AMAP mileage, AIA/small pool, and SA deadlines', async () => {
  assert.equal(euVatError('DE123456789'), null);
  assert.notEqual(euVatError('DE123'), null);
  assert.equal(classifySupply('IE', 'DE', 'DE123456789'), 'eu-b2b');
  assert.equal(classifySupply('GB', 'DE', 'DE123456789'), 'non-eu');
  assert.equal(ukSimplifiedWfh(1200, 2026).deduction, 12 * 1_800); // 100 hrs/mo -> £18/mo
  assert.ok(ukIncomeTaxEstimate(5_000_000, 2026).total > 0);

  // AMAP mileage: 12,000 miles = 10,000 * 45p + 2,000 * 25p = £4,500 + £500 = £5,000
  const claim = carClaim('GB', 2026, [{ date: '2025-10-01', distanceTenths: 120_000 }], {});
  assert.equal(claim.deduction, 500_000);

  // UK Capital Allowances: AIA 100% and small-pool £1,000 write-off
  const ca = depreciationYear('GB', [
    { id: 1, name: 'Laptop', bought: '2025-06-01', cost: 200_000, businessPct: 100, method: 'aia' },
    { id: 2, name: 'Desk', bought: '2025-06-01', cost: 80_000, businessPct: 100, method: 'uk-main' },
  ], 2026, '04-06', () => ({ writeOff: 100_000 }));
  assert.equal(ca.find((r) => r.id === 1)!.claimed, 200_000);
  assert.equal(ca.find((r) => r.id === 2)!.claimed, 80_000, 'Main pool <= £1,000 written off in full');

  const b = await makeBooks({ name: 'Bristol Studio', country: 'GB', fiscalYearStart: '04-06', taxEnabled: true });
  b.run(() => {
    updateSettings({ taxId: 'GB 123 4567 89' });
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const sw = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Software & Subscriptions'")!.id;
    const services = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Services'")!.id;
    // Domestic sale £1,000 + £200 VAT
    saveEntry({ date: '2025-07-10', kind: 'income', amount: 120_000, accountId: bank, categoryId: services, taxCode: 'GST' });
    // Reverse-charge US SaaS purchase £500 (0% charged on bank, self-assessed £100 VAT in Boxes 1 & 4)
    saveEntry({ date: '2025-07-15', kind: 'expense', amount: 50_000, accountId: bank, categoryId: sw, taxCode: 'RC' });

    const vat = ukVatReport({ from: '2025-07-01', to: '2025-09-30', basis: 'accrual' });
    assert.equal(vat.figures['1'], 30_000, '£200 domestic + £100 RC output');
    assert.equal(vat.figures['4'], 10_000, '£100 RC input credit');
    assert.equal(vat.figures['6'], 150_000, '£1,000 sale + £500 RC net');
    assert.equal(vat.figures['7'], 50_000, '£500 RC net purchase');

    const mtd = buildMtdVatBridgeCsv({
      vatNumber: 'GB123456789',
      periodStart: '2025-07-01',
      periodEnd: '2025-09-30',
      rows: [
        { code: '1', label: 'Box 1', value: 30_000 },
        { code: '6', label: 'Box 6', value: 150_099 },
      ],
    });
    assert.equal(mtd.find((r) => r[0] === '6')![2], '1500', 'Box 6 drops pence');

    // SA103 with simplified WFH + mileage
    saveTrip({ date: '2025-08-01', distanceTenths: 1000, purpose: 'Client visit' }); // 100 mi -> £45
    setYearInputs({ year: 2026, homeOfficeHours: 600 }); // 50 hrs/mo -> £10/mo -> £120/yr
    const sa = incomeReturnReport({ from: '2025-04-06', to: '2026-04-05', basis: 'accrual' });
    assert.equal(sa.country, 'GB');
    assert.equal(sa.lines.find((l) => l.key === 'uk-car-travel')!.total, 4_500);

    // Self Assessment 31 Jan deadline appears in early January
    const dl = allDeadlines({ today: '2026-01-10', days: 30 }, dummyHelpers);
    assert.ok(dl.some((d) => d.due === '2026-01-31'));

    const tb = trialBalance('2026-04-05');
    assert.equal(tb.debit, tb.credit);
  });
  b.close();
});

// ---- India 4.3.1-4.3.4: GSTR-1, ITC split & RCM, TDS, 44ADA -----------------

test('India GSTR-1 JSON, ITC head split, RCM, Rule 88A, Section 170, TDS, and 44ADA', async () => {
  assert.equal(roundRupee(12_349), 12_300);
  assert.equal(roundRupee(12_350), 12_400);
  const so = inItcSetOff({ outIgst: 1_000, outCgst: 2_000, outSgst: 2_000, itcIgst: 3_500, itcCgst: 1_000, itcSgst: 0 });
  // IGST credit 3500 -> clears 1000 IGST, then 2000 CGST, then 500 SGST -> 1500 SGST cash remains, 1000 CGST credit carried
  assert.equal(so.cashIgst, 0);
  assert.equal(so.cashCgst, 0);
  assert.equal(so.cashSgst, 1_500);
  assert.equal(so.carryCgst, 1_000);

  const b = await makeBooks({ name: 'Pune Studio', country: 'IN', fiscalYearStart: '04-01', taxEnabled: true, taxRatePpm: 180_000 });
  b.run(() => {
    updateSettings({ taxId: '27AAPFU0939F1ZV', homeState: '27', lutNumber: 'AD270000000000X' });
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const services = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Services'")!.id;
    const office = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Office Supplies'")!.id;

    // B2B intra-state customer (with 10% TDS)
    const b2bCust = saveContact({ kind: 'customer', name: 'Mumbai Corp', state: '27', tin: '27AAPFU0939F2ZU', whtRatePpm: 100_000 });
    // Inter-state B2CL customer (> Rs 1,00,000)
    const b2clCust = saveContact({ kind: 'customer', name: 'Delhi Client', state: '07' });
    // Export customer
    const expCust = saveContact({ kind: 'customer', name: 'US Client', country: 'US' });

    const inv1 = saveInvoice({
      contactId: b2bCust, issueDate: '2026-06-10', dueDate: '2026-07-10', pricesIncludeTax: false, status: 'sent',
      lines: [{ description: 'Consulting', qtyMilli: 1000, unitPrice: 100_000, categoryId: services, taxCode: 'GST', hsn: '998391' }],
    });
    recordPayment({ invoiceId: inv1, date: '2026-06-20', amount: 108_000, withheld: 10_000, accountId: bank });

    saveInvoice({
      contactId: b2clCust, issueDate: '2026-06-12', dueDate: '2026-07-12', pricesIncludeTax: false, status: 'sent',
      lines: [{ description: 'Large project', qtyMilli: 1000, unitPrice: 12_000_000, categoryId: services, taxCode: 'GST', hsn: '998391' }],
    });
    saveInvoice({
      contactId: expCust, issueDate: '2026-06-15', dueDate: '2026-07-15', pricesIncludeTax: false, status: 'sent',
      lines: [{ description: 'Export design', qtyMilli: 1000, unitPrice: 200_000, categoryId: services, taxCode: 'GST', hsn: '998391' }],
    });

    // Inter-state vendor bill (IGST ITC) + RCM legal expense
    const karnatakaVendor = saveContact({ kind: 'vendor', name: 'Bengaluru Cloud', state: '29', tin: '29AAPFU0939F1ZR' });
    saveInvoice({
      docType: 'bill', contactId: karnatakaVendor, issueDate: '2026-06-18', dueDate: '2026-07-18', pricesIncludeTax: false, status: 'sent',
      lines: [{ description: 'Hosting', qtyMilli: 1000, unitPrice: 50_000, categoryId: office, taxCode: 'GST' }],
    });
    saveEntry({ date: '2026-06-19', kind: 'expense', amount: 10_000, accountId: bank, categoryId: office, taxCode: 'RC' });

    const g1 = gstr1Report({ from: '2026-06-01', to: '2026-06-30' });
    assert.equal(g1.summary.b2bCount, 1);
    assert.equal(g1.summary.b2clCount, 1);
    assert.equal(g1.summary.expCount, 1);
    assert.equal(g1.summary.hsnRows, 2, '18% and 0% LUT rows for 998391');
    assert.equal(g1.fp, '062026');

    const g3b = inGstReport({ from: '2026-06-01', to: '2026-06-30' });
    assert.equal(g3b.figures.itcIgst, 9_000, 'Inter-state vendor bill ITC goes to IGST');
    assert.equal(g3b.figures.rcmTax, 1_800, '18% RCM on Rs 100 expense');
    assert.equal(g3b.figures.itcCgst, 900);
    assert.equal(g3b.figures.itcSgst, 900);

    const tds = inTdsReport({ from: '2026-04-01', to: '2027-03-31' });
    assert.equal(tds.total, 10_000);
    assert.equal(tds.byClient[0].gstin, '27AAPFU0939F2ZU');

    const p44 = in44adaReport({ year: 2027 });
    assert.equal(p44.grossReceipts, 12_300_000);
    assert.equal(p44.presumptiveProfit, 6_150_000);
    assert.equal(p44.eligibleStandard, true);

    // Deadlines include GSTR-1 (11th), GSTR-3B (20th), and LUT renewal (31 Mar)
    const julyDl = allDeadlines({ today: '2026-07-02', days: 30 }, dummyHelpers);
    assert.ok(julyDl.some((d) => d.title.startsWith('GSTR-1') && d.due === '2026-07-11'));
    assert.ok(julyDl.some((d) => d.title.startsWith('GSTR-3B') && d.due === '2026-07-20'));
    const marDl = allDeadlines({ today: '2027-03-10', days: 30 }, dummyHelpers);
    assert.ok(marDl.some((d) => /LUT/.test(d.title) && d.due === '2027-03-31'));
  });
  b.close();
});

// ---- 5.1 & Canada 4.2: BC PST, QC QST, Quick Method, T2125, CCA, T4A --------

test('Canada BC PST 7% is collected on sales, stays in expense cost on purchases, and balances on ledger', async () => {
  const b = await makeBooks({ name: 'Vancouver Studio', country: 'CA', fiscalYearStart: '01-01', taxEnabled: true });
  b.run(() => {
    updateSettings({ homeState: 'BC', provTaxEnabled: true, provTaxId: 'PST-1234-5678' });
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const services = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Services'")!.id;
    const supplies = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Office Supplies'")!.id;

    // Sale in BC: $100 net + $5 GST + $7 BC PST = $112 total
    const bcCust = saveContact({ kind: 'customer', name: 'BC Client', state: 'BC' });
    const inv = getInvoice(saveInvoice({
      contactId: bcCust, issueDate: '2026-05-10', dueDate: '2026-06-10', pricesIncludeTax: false, status: 'sent',
      lines: [{ description: 'Design', qtyMilli: 1000, unitPrice: 10_000, categoryId: services, taxCode: 'GST' }],
    }));
    assert.equal(inv.total, 11_200);
    assert.equal(inv.tax, 1_200);
    assert.equal(inv.lines[0].lineTaxes!.length, 2);

    // Purchase in BC: $100 net + $5 GST + $7 PST = $112 gross -> only $5 GST is claimable; $7 PST stays in expense ($107)!
    const bcVendor = saveContact({ kind: 'vendor', name: 'BC Supply', state: 'BC' });
    const bill = getInvoice(saveInvoice({
      docType: 'bill', contactId: bcVendor, issueDate: '2026-05-12', dueDate: '2026-06-12', pricesIncludeTax: false, status: 'sent',
      lines: [{ description: 'Paper', qtyMilli: 1000, unitPrice: 10_000, categoryId: supplies, taxCode: 'GST' }],
    }));
    assert.equal(bill.total, 11_200);
    assert.equal(bill.tax, 500, 'Only federal GST is claimable');
    assert.equal(bill.net, 10_700, 'Non-claimable BC PST stays in expense');

    // Federal GST/HST report excludes BC PST from Line 103 and shows PST separately!
    const gst = caGstReport({ from: '2026-05-01', to: '2026-05-31' });
    assert.equal(gst.figures['103'], 500);
    assert.equal(gst.figures['106'], 500);
    assert.equal(gst.figures.provCollected, 700);
    assert.equal(gst.figures.provCredits, 0);

    // Balance Sheet has separate PST liability of $7.00, and ledger balances!
    const bs = balanceSheet({ asOf: '2026-05-31', yearStart: '2026-01-01' });
    assert.equal(bs.totals.assets, bs.totals.liabilities + bs.totals.equity);
    const pstAcct = bs.liabilities.flatMap((g) => g.items).find((i) => i.key === 'tax:provincial');
    assert.equal(pstAcct?.name, 'PST');
    assert.equal(pstAcct?.amount, 700);

    // Suppress unused bank lint
    assert.ok(bank > 0);
  });
  b.close();
});

test('Canada QC QST 9.975% claims ITR (and 50% on Meals), Quick Method, T2125, CCA, and T4A', async () => {
  const b = await makeBooks({ name: 'Montreal Studio', country: 'CA', fiscalYearStart: '01-01', taxEnabled: true });
  b.run(() => {
    updateSettings({ homeState: 'QC', provTaxEnabled: true, provTaxId: '1234567890 TQ 0001' });
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const services = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Services'")!.id;
    const meals = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Meals & Entertainment'")!.id;
    const contractors = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Contractors'")!.id;

    // QC sale: $100 + $5 GST + $9.98 QST = $114.98
    const qcCust = saveContact({ kind: 'customer', name: 'Montreal Co', state: 'QC' });
    saveInvoice({
      contactId: qcCust, issueDate: '2026-04-10', dueDate: '2026-05-10', pricesIncludeTax: false, status: 'sent',
      lines: [{ description: 'Advisory', qtyMilli: 1000, unitPrice: 10_000, categoryId: services, taxCode: 'GST' }],
    });
    // QC Meals expense ($114.98 inc 5% GST + 9.975% QST): 50% claimable -> $2.50 GST + $4.99 QST = $7.49!
    saveEntry({ date: '2026-04-15', kind: 'expense', amount: 11_498, accountId: bank, categoryId: meals });

    const gst = caGstReport({ from: '2026-04-01', to: '2026-04-30' });
    assert.equal(gst.figures['103'], 500);
    assert.equal(gst.figures['106'], 250);
    assert.equal(gst.figures.provCollected, 998);
    assert.equal(gst.figures.provCredits, 499);

    const tb = trialBalance('2026-04-30');
    assert.equal(tb.debit, tb.credit);

    // Quick Method
    updateSettings({ caQuickMethod: true, caQuickRatePpm: 36_000 });
    const qm = caGstReport({ from: '2026-04-01', to: '2026-04-30' });
    assert.equal(qm.figures.quickMethod, 1);
    assert.equal(qm.figures.quickRemittance, Math.round((10_500 * 36_000) / 1_000_000));
    assert.equal(qm.figures.quickCredit, Math.round(10_500 * 0.01));

    // CCA Class 50 (55% with half-year rule = 27.5% in year 1) + T2125
    saveAsset({ name: 'MacBook Pro', bought: '2026-02-01', cost: 200_000, method: 'cca50' });
    postDepreciation(2026);
    const t2125 = incomeReturnReport({ from: '2026-01-01', to: '2026-12-31', basis: 'accrual' });
    assert.equal(t2125.country, 'CA');
    assert.equal(t2125.lines.find((l) => l.key === 'ca-cca')!.total, 55_000, '55% * 0.5 = 27.5% of $2,000 = $550');

    // T4A contractor payments (>= $500)
    const sub = saveContact({ kind: 'vendor', name: 'Alex Dev', is1099: true });
    saveEntry({ date: '2026-06-01', kind: 'expense', amount: 80_000, accountId: bank, categoryId: contractors, contactId: sub, taxCode: 'ZER' });
    const t4a = t4aReport({ year: 2026 });
    assert.equal(t4a.payees.length, 1);
    assert.equal(t4a.payees[0].overThreshold, true);
    assert.equal(t4a.payees[0].net, 80_000);
  });
  b.close();
});

// ---- 5.3 & 5.5: Document locales and Singapore, Ireland, South Africa -------

test('document locale formatting formats numbers and dates independently of OS locale', () => {
  const de = formatMoney(123_456, 'EUR', 'narrow', 'de-DE');
  assert.ok(de.includes('1.234,56'), `expected German format, got ${de}`);
  const us = formatMoney(123_456, 'USD', 'narrow', 'en-US');
  assert.ok(us.includes('1,234.56'), `expected US format, got ${us}`);
  const frDate = formatDay('2026-05-10', 'dmy', 'fr-FR');
  assert.ok(/mai/i.test(frDate), `expected French month, got ${frDate}`);
});

test('Singapore (SG): UEN validation, 9% GST Form F5, and IRAS due dates', async () => {
  assert.equal(sgUenError('53123456X'), null);
  assert.equal(sgUenError('M2-1234567-8'), null);
  assert.notEqual(sgUenError('INVALID'), null);
  assert.equal(sgGstDue('2026-03-31'), '2026-04-30');

  const b = await makeBooks({ name: 'Lion City Studio', country: 'SG', fiscalYearStart: '01-01', taxEnabled: true });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const services = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Services'")!.id;
    const office = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Office Supplies'")!.id;

    saveEntry({ date: '2026-02-10', kind: 'income', amount: 109_000, accountId: bank, categoryId: services, taxCode: 'GST' }); // S$1,000 + S$90 GST
    saveEntry({ date: '2026-02-12', kind: 'income', amount: 50_000, accountId: bank, categoryId: services, taxCode: 'ZER' }); // S$500 export
    saveEntry({ date: '2026-02-15', kind: 'expense', amount: 21_800, accountId: bank, categoryId: office, taxCode: 'GST' }); // S$200 + S$18 GST

    const f5 = sgGstReport({ from: '2026-01-01', to: '2026-03-31' });
    assert.equal(f5.figures['1'], 100_000);
    assert.equal(f5.figures['2'], 50_000);
    assert.equal(f5.figures['5'], 20_000);
    assert.equal(f5.figures['6'], 9_000);
    assert.equal(f5.figures['7'], 1_800);
  });
  b.close();
});

test('Ireland (IE): VAT validation, multi-rate VAT, EU reverse charge VAT3/VIES, and ROS due date', async () => {
  assert.equal(ieVatError('IE1234567FA'), null);
  assert.notEqual(ieVatError('IE123'), null);
  assert.equal(ieVatDue('2026-02-28'), '2026-03-23');

  const b = await makeBooks({ name: 'Dublin Studio', country: 'IE', fiscalYearStart: '01-01', taxEnabled: true });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const services = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Services'")!.id;
    const sw = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Software & Subscriptions'")!.id;

    // 23% domestic sale (€1,000 + €230 VAT)
    saveEntry({ date: '2026-01-15', kind: 'income', amount: 123_000, accountId: bank, categoryId: services, taxCode: 'GST' });
    // EU B2B reverse-charge sale (€800 -> ES1 for VIES, €0 VAT)
    saveEntry({ date: '2026-01-20', kind: 'income', amount: 80_000, accountId: bank, categoryId: services, taxCode: 'RCS' });
    // EU B2B reverse-charge purchase (€500 -> self-assessed €115 VAT in T1 & T2, net in ES2)
    saveEntry({ date: '2026-01-25', kind: 'expense', amount: 50_000, accountId: bank, categoryId: sw, taxCode: 'RC' });

    const vat3 = ieVatReport({ from: '2026-01-01', to: '2026-02-28', basis: 'cash' });
    assert.equal(vat3.figures.T1, 23_000 + 11_500);
    assert.equal(vat3.figures.T2, 11_500);
    assert.equal(vat3.figures.ES1, 80_000);
    assert.equal(vat3.figures.ES2, 50_000);
  });
  b.close();
});

test('South Africa (ZA): SARS VAT validation, 15% VAT201, Mar-Feb FY, and IRP6 deadlines', async () => {
  assert.equal(zaVatError('4123456789'), null);
  assert.notEqual(zaVatError('5123456789'), null);
  // 2026-05-31 is Sunday -> SARS eFiling due Friday 2026-05-29
  assert.equal(zaVatDue('2026-04-30'), '2026-05-29');

  const b = await makeBooks({ name: 'Cape Town Studio', country: 'ZA', fiscalYearStart: '03-01', taxEnabled: true });
  b.run(() => {
    const { db } = getBooks();
    const bank = one<{ id: number }>(db, 'SELECT id FROM accounts LIMIT 1')!.id;
    const services = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Services'")!.id;
    const office = one<{ id: number }>(db, "SELECT id FROM categories WHERE name = 'Office Supplies'")!.id;

    saveEntry({ date: '2026-03-10', kind: 'income', amount: 115_000, accountId: bank, categoryId: services, taxCode: 'GST' }); // R1,000 + R150 VAT
    saveEntry({ date: '2026-03-15', kind: 'income', amount: 40_000, accountId: bank, categoryId: services, taxCode: 'ZER' });
    saveEntry({ date: '2026-03-20', kind: 'expense', amount: 23_000, accountId: bank, categoryId: office, taxCode: 'GST' }); // R200 + R30 VAT

    const v201 = zaVatReport({ from: '2026-03-01', to: '2026-04-30', basis: 'accrual' });
    assert.equal(v201.figures['1'], 115_000);
    assert.equal(v201.figures['2'], 40_000);
    assert.equal(v201.figures['4'], 15_000);
    assert.equal(v201.figures['15'], 3_000);

    // IRP6 provisional tax due 31 Aug
    const dl = allDeadlines({ today: '2026-08-10', days: 30 }, dummyHelpers);
    assert.ok(dl.some((d) => /IRP6/.test(d.title) && d.due === '2026-08-31'));
  });
  b.close();
});

// ---- Polish items: NZ ACC levies, UK/CA holidays, UK MTD ITSA reminders -----

test('NZ ACC levy estimate calculates Earners, Working Safer, optional Work levy, and caps at max liable earnings', async () => {
  const est = nzAccLevyEstimate(10_000_000, 2026, 0.5); // $100,000 profit, 0.5% Work levy
  assert.equal(est.liable, 10_000_000);
  assert.equal(est.earners, 167_000); // 1.67%
  assert.equal(est.workingSafer, 8_000); // 0.08%
  assert.equal(est.work, 50_000); // 0.50%
  assert.equal(est.totalExGst, 225_000);
  assert.equal(est.totalIncGst, 258_750);

  const capped = nzAccLevyEstimate(30_000_000, 2026, 0);
  assert.equal(capped.liable, 15_279_000, 'Capped at 2025-26 ACC max liable earnings');

  const b = await makeBooks({ name: 'Wellington Studio', country: 'NZ', fiscalYearStart: '04-01', taxEnabled: true });
  b.run(() => {
    setYearInputs({ year: 2026, accWorkLevyPct: 0.4 });
    const prov = provisionalTax({ year: 2026, today: '2026-03-31' }, () => ({ income: 8_000_000, net: 8_000_000 }));
    assert.equal(prov.accLevy.liable, 8_000_000);
    assert.equal(prov.accLevy.workPct, 0.4);
    assert.equal(prov.accLevy.work, 32_000);
    assert.ok(prov.accLevy.totalIncGst > prov.accLevy.totalExGst);
  });
  b.close();
});

test('UK & Canada holiday tables shift payment/filing due dates properly', () => {
  const gb2026 = publicHolidays('GB', 2026);
  assert.ok(gb2026.has('2026-05-04'), 'Early May bank holiday 2026');
  assert.ok(gb2026.has('2026-05-25'), 'Spring bank holiday 2026');
  assert.ok(gb2026.has('2026-08-31'), 'Summer bank holiday 2026');
  // 2027-02-07 is Sunday -> HMRC cleared payment due Friday 2027-02-05
  assert.equal(ukVatPaymentDue('2026-12-31'), '2027-02-05');

  const ca2026 = publicHolidays('CA', 2026);
  assert.ok(ca2026.has('2026-05-18'), 'Victoria Day 2026');
  assert.ok(ca2026.has('2026-07-01'), 'Canada Day 2026');
  assert.ok(ca2026.has('2026-09-07'), 'Labour Day 2026');
  assert.ok(ca2026.has('2026-09-30'), 'National Day for Truth and Reconciliation 2026');
  assert.ok(ca2026.has('2026-10-12'), 'Thanksgiving 2026');
  assert.ok(ca2026.has('2026-11-11'), 'Remembrance Day 2026');
  // Aug 2026 monthly GST return due 30 Sep 2026 (federal statutory holiday) -> shifts to 2026-10-01
  assert.equal(caGstDue('2026-08-01', '2026-08-31'), '2026-10-01');
});

test('UK MTD for Income Tax quarterly reminders only appear when ukMtdItsa is enabled', async () => {
  const qs = ukMtdItsaQuarters(2027);
  assert.deepEqual(qs.map((q) => q.due), ['2026-08-07', '2026-11-07', '2027-02-07', '2027-05-07']);

  const b = await makeBooks({ name: 'London Freelance', country: 'GB', fiscalYearStart: '04-06', taxEnabled: false });
  b.run(() => {
    const offDl = allDeadlines({ today: '2026-07-20', days: 30 }, dummyHelpers);
    assert.ok(!offDl.some((d) => /MTD for Income Tax/.test(d.title)), 'No MTD ITSA reminder when disabled');

    updateSettings({ ukMtdItsa: true });
    const onDl = allDeadlines({ today: '2026-07-20', days: 30 }, dummyHelpers);
    assert.ok(onDl.some((d) => /MTD for Income Tax/.test(d.title) && d.due === '2026-08-07'), 'Q1 MTD ITSA due 7 Aug');
  });
  b.close();
});
