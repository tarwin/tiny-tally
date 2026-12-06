// Profit & Loss, the BAS and NZ GST return, US sales tax and Schedule C,
// and lodged tax returns.
import { all, getBooks, one, run } from './db';
import { budgetFor } from './budgets';
import { summarise } from './entries';
import { booksProfile, getSettings, metaValue, updateSettings } from './settings';
import { TAXABLE_CODES, basLabelsFor, isTaxableCode, nzBoxesFor, type TaxCode } from '../src/shared/tax';
import { gstSplit, gstinState } from '../src/shared/india';
import { buildGstr1, type Gstr1DocInput } from '../src/shared/gstr1';
import { incomeYearRange } from '../src/shared/incomeYear';
import {
  rulesFor,
  adjustmentGst,
  adjustmentTotals,
  isReturnKind,
  type Adjustment,
  type AdjustmentContext,
  type AdjustmentDef,
  type ReturnFigures,
  type ReturnInputs,
  type ReturnKind,
} from '../src/shared/taxReturns';
import { partOf, scheduleCFor } from '../src/shared/scheduleC';
import { homeOfficeDeduction } from '../src/shared/usTaxYears';
import { yearInputs } from './taxYear';
import { carYear, mileageBetween } from './trips';
import { incomeReturnFor } from '../src/shared/incomeReturnLines';
import { incomeYearOf } from '../src/shared/incomeYear';
import { auTaxYear } from '../src/shared/auTaxYears';
import { nzTaxYear } from '../src/shared/nzTaxYears';
import { ukSimplifiedWfh } from '../src/shared/ukTaxYears';
import { caDefaultQuickRatePpm, caTaxYear } from '../src/shared/caTaxYears';
import { distanceUnit } from '../src/shared/carRates';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
type Basis = 'cash' | 'accrual';

function range(from: string, to: string) {
  if (!DATE.test(from) || !DATE.test(to)) throw new Error('Pick a date range.');
  if (to < from) throw new Error('The end date is before the start date.');
}

export function profitAndLoss(p: { from: string; to: string; basis: Basis; compareFrom?: string; compareTo?: string; budget?: boolean }) {
  range(p.from, p.to);
  const current = summarise({ from: p.from, to: p.to, basis: p.basis });
  const compare = p.compareFrom && p.compareTo ? summarise({ from: p.compareFrom, to: p.compareTo, basis: p.basis }) : null;
  const budget = p.budget ? budgetFor(p.from, p.to) : null;
  // Budgeted categories show even before anything has happened in them.
  const budgeted = budget?.size
    ? all<{ id: number; name: string; kind: string }>(getBooks().db,
        `SELECT id, name, kind FROM categories WHERE id IN (${[...budget.keys()].map(Number).join(',')})`)
    : [];
  type Row = { id: number; name: string; total: number; compare: number; budget?: number; children?: Row[] };
  const cats = new Map(all<{ id: number; name: string; parentId: number | null }>(getBooks().db,
    'SELECT id, name, parent_id AS parentId FROM categories').map((c) => [c.id, c]));
  const byTotal = (a: Row, b: Row) => b.total - a.total || (b.budget ?? 0) - (a.budget ?? 0) || a.name.localeCompare(b.name);
  /** Sub-categories under their parent, whose row totals them all. */
  const nest = (rows: Row[]) => {
    const top = new Map<number, Row>();
    const kids = new Map<number, Row[]>();
    for (const r of rows) {
      const parentId = cats.get(r.id)?.parentId;
      if (parentId) (kids.get(parentId) ?? kids.set(parentId, []).get(parentId)!).push(r);
      else top.set(r.id, r);
    }
    for (const [parentId, children] of kids) {
      const own = top.get(parentId);
      // Amounts on the parent itself sit beside its sub-categories.
      if (own && (own.total || own.compare || own.budget)) children.push({ ...own, name: `${own.name} (other)` });
      const row: Row = { id: parentId, name: cats.get(parentId)!.name, total: 0, compare: 0, ...(budget ? { budget: 0 } : {}), children: children.sort(byTotal) };
      for (const c of children) {
        row.total += c.total;
        row.compare += c.compare;
        if (budget) row.budget! += c.budget ?? 0;
      }
      top.set(parentId, row);
    }
    return [...top.values()].sort(byTotal);
  };
  const rowsFor = (kind: 'income' | 'expense') => {
    const map = new Map<number, Row>();
    for (const r of current.byCategory.filter((r: any) => r.kind === kind)) {
      map.set(r.id, { id: r.id, name: r.name, total: r.total, compare: 0 });
    }
    for (const r of compare?.byCategory.filter((r: any) => r.kind === kind) ?? []) {
      const row = map.get(r.id) ?? { id: r.id, name: r.name, total: 0, compare: 0 };
      row.compare = r.total;
      map.set(r.id, row);
    }
    if (budget) {
      for (const c of budgeted.filter((c) => c.kind === kind)) {
        if (!map.has(c.id)) map.set(c.id, { id: c.id, name: c.name, total: 0, compare: 0 });
      }
      for (const row of map.values()) row.budget = budget.get(row.id) ?? 0;
    }
    return nest([...map.values()]);
  };
  const income = rowsFor('income');
  const expense = rowsFor('expense');
  const budgetSum = (rows: { budget?: number }[]) => rows.reduce((t, r) => t + (r.budget ?? 0), 0);
  // Not profit or loss, but people look for it here: GST paid, drawings, loans, assets.
  const other = (current as any).other.map((r: any) => ({
    ...r,
    compare: (compare as any)?.other.find((c: any) => c.id === r.id)?.total ?? 0,
  }));
  return {
    other,
    income,
    expense,
    totals: {
      income: current.income,
      expense: current.expense,
      net: current.income - current.expense,
      compareIncome: compare?.income ?? 0,
      compareExpense: compare?.expense ?? 0,
      compareNet: compare ? compare.income - compare.expense : 0,
      ...(budget
        ? { budgetIncome: budgetSum(income), budgetExpense: budgetSum(expense), budgetNet: budgetSum(income) - budgetSum(expense) }
        : {}),
    },
  };
}

/**
 * Cash flow (direct method): every money account together, credit cards as
 * negative cash. Transfers between them cancel out; journals move no cash.
 * Opening plus the movements always comes to closing.
 */
export function cashFlow(p: { from: string; to: string }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const rows = all<{ class: string; id: number; name: string; amount: number }>(db,
    `SELECT COALESCE(c.class, 'pnl') AS class, COALESCE(c.id, 0) AS id, COALESCE(c.name, 'Uncategorised') AS name,
            SUM(CASE l.kind WHEN 'income' THEN l.gross ELSE -l.gross END) AS amount
     FROM ledger_cash l
     JOIN entries e ON e.id = l.entry_id
     JOIN accounts a ON a.id = e.account_id
     LEFT JOIN categories c ON c.id = l.category_id
     WHERE a.holds IS NULL AND l.date BETWEEN ? AND ?
     GROUP BY c.id
     ORDER BY c.name`, p.from, p.to);
  const byClass = (...classes: string[]) => rows.filter((r) => classes.includes(r.class) && r.amount !== 0).map((r) => ({ label: r.name, amount: r.amount }));
  // Day-to-day: money from sales in, money for expenses out, then each tax payment or refund.
  const pnl = one<{ received: number; paid: number }>(db,
    `SELECT COALESCE(SUM(CASE WHEN l.kind = 'income' THEN l.gross END), 0) AS received,
            COALESCE(SUM(CASE WHEN l.kind = 'expense' THEN l.gross END), 0) AS paid
     FROM ledger_cash l
     JOIN entries e ON e.id = l.entry_id
     JOIN accounts a ON a.id = e.account_id
     LEFT JOIN categories c ON c.id = l.category_id
     WHERE a.holds IS NULL AND l.date BETWEEN ? AND ? AND COALESCE(c.class, 'pnl') = 'pnl'`, p.from, p.to)!;
  // Transfers between real cash accounts and tax-holding accounts move real cash.
  const holdTransfers = all<{ label: string; amount: number }>(db,
    `SELECT CASE WHEN a.holds IS NOT NULL THEN a.name ELSE ta.name END AS label,
            SUM(CASE WHEN a.holds IS NOT NULL THEN e.amount ELSE -e.amount END) AS amount
     FROM entries e
     JOIN accounts a ON a.id = e.account_id
     JOIN accounts ta ON ta.id = e.to_account_id
     WHERE e.kind = 'transfer' AND (a.holds IS NULL) <> (ta.holds IS NULL) AND e.date BETWEEN ? AND ?
     GROUP BY label
     ORDER BY label`, p.from, p.to).filter((r) => r.amount !== 0);
  const section = (lines: { label: string; amount: number }[]) => ({ lines, total: lines.reduce((t, l) => t + l.amount, 0) });
  const operating = section([
    { label: 'Received from customers and other income', amount: pnl.received },
    { label: 'Paid to suppliers and for expenses', amount: -pnl.paid },
    ...byClass('tax'),
    ...holdTransfers,
  ].filter((l) => l.amount !== 0));
  const investing = section(byClass('asset'));
  const financing = section(byClass('owner', 'loan'));

  // Cash on hand: opening balances of real money accounts already tracked, plus every movement so far.
  const cashOn = (date: string) => one<{ n: number }>(db,
    `SELECT COALESCE((SELECT SUM(opening_balance) FROM accounts WHERE holds IS NULL AND opening_date <= ?1), 0)
          + COALESCE((SELECT SUM(
              CASE
                WHEN e.kind = 'income' AND a.holds IS NULL THEN e.amount
                WHEN e.kind = 'expense' AND a.holds IS NULL THEN -e.amount
                WHEN e.kind = 'transfer' AND a.holds IS NULL AND ta.holds IS NOT NULL THEN -e.amount
                WHEN e.kind = 'transfer' AND a.holds IS NOT NULL AND ta.holds IS NULL THEN e.amount
                ELSE 0
              END)
              FROM entries e
              JOIN accounts a ON a.id = e.account_id
              LEFT JOIN accounts ta ON ta.id = e.to_account_id
              WHERE e.date <= ?1), 0) AS n`, date)!.n;
  const dayBefore = (() => {
    const d = new Date(Date.UTC(Number(p.from.slice(0, 4)), Number(p.from.slice(5, 7)) - 1, Number(p.from.slice(8, 10)) - 1));
    return d.toISOString().slice(0, 10);
  })();
  // Accounts that started being tracked during the period bring their opening balance with them.
  const started = one<{ n: number }>(db,
    'SELECT COALESCE(SUM(opening_balance), 0) AS n FROM accounts WHERE holds IS NULL AND opening_date BETWEEN ? AND ?', p.from, p.to)!.n;
  const net = operating.total + investing.total + financing.total;
  return { operating, investing, financing, net, opening: cashOn(dayBefore), started, closing: cashOn(p.to) };
}

/** Income and expenses per calendar month (before tax), oldest first, with empty months filled in. */
export function monthlyTotals(p: { from: string; to: string; basis?: Basis }) {
  range(p.from, p.to);
  const view = p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash';
  const found = new Map(all<{ month: string; income: number; expense: number }>(getBooks().db,
    `SELECT substr(l.date, 1, 7) AS month,
            COALESCE(SUM(CASE WHEN l.kind = 'income' THEN l.gross - l.tax END), 0) AS income,
            COALESCE(SUM(CASE WHEN l.kind = 'expense' THEN l.gross - l.tax END), 0) AS expense
     FROM ${view} l LEFT JOIN categories c ON c.id = l.category_id
     WHERE l.date BETWEEN ? AND ? AND COALESCE(c.class, 'pnl') = 'pnl'
     GROUP BY month`, p.from, p.to).map((r) => [r.month, r]));
  const out = [];
  let [y, m] = p.from.slice(0, 7).split('-').map(Number);
  for (let key = p.from.slice(0, 7); key <= p.to.slice(0, 7); key = `${y}-${String(m).padStart(2, '0')}`) {
    out.push(found.get(key) ?? { month: key, income: 0, expense: 0 });
    if (++m > 12) [y, m] = [y + 1, 1];
  }
  return out;
}

/**
 * Sales by customer, or expenses by supplier: the P&L's income or expense
 * total split by contact (before tax), with the previous period beside it.
 */
export function byContact(p: { from: string; to: string; basis: Basis; kind: 'income' | 'expense'; compareFrom?: string; compareTo?: string }) {
  range(p.from, p.to);
  if (p.kind !== 'income' && p.kind !== 'expense') throw new Error('Choose sales or expenses.');
  const view = p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash';
  const sums = (from: string, to: string) => all<{ id: number; name: string; total: number; count: number }>(getBooks().db,
    `SELECT COALESCE(ct.id, 0) AS id, COALESCE(ct.name, 'No contact') AS name, SUM(l.gross - l.tax) AS total, COUNT(*) AS count
     FROM ${view} l
     LEFT JOIN categories c ON c.id = l.category_id
     LEFT JOIN contacts ct ON ct.id = l.contact_id
     WHERE l.kind = ? AND l.date BETWEEN ? AND ? AND COALESCE(c.class, 'pnl') = 'pnl'
     GROUP BY ct.id`, p.kind, from, to);
  const map = new Map<number, { id: number; name: string; total: number; count: number; compare: number }>();
  for (const r of sums(p.from, p.to)) map.set(r.id, { ...r, compare: 0 });
  if (p.compareFrom && p.compareTo) {
    range(p.compareFrom, p.compareTo);
    for (const r of sums(p.compareFrom, p.compareTo)) {
      const row = map.get(r.id) ?? { id: r.id, name: r.name, total: 0, count: 0, compare: 0 };
      row.compare = r.total;
      map.set(r.id, row);
    }
  }
  const rows = [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return {
    rows,
    total: rows.reduce((t, r) => t + r.total, 0),
    compareTotal: rows.reduce((t, r) => t + r.compare, 0),
  };
}

export interface BasFigures {
  G1: number;
  G2: number;
  G3: number;
  G4: number;
  G10: number;
  G11: number;
  '1A': number;
  '1B': number;
  /** Amounts withheld where no ABN was quoted (not a GST label). */
  W4?: number;
}

/** BAS labels in cents, plus every row that fed them. */
export function basReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const view = p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash';
  const rows = all<any>(db,
    `SELECT l.entry_id AS entryId, l.invoice_id AS invoiceId, l.date, l.kind, l.gross, l.tax, l.tax_code AS taxCode,
            l.memo, c.name AS categoryName, ct.name AS contactName
     FROM ${view} l
     LEFT JOIN categories c ON c.id = l.category_id
     LEFT JOIN contacts ct ON ct.id = l.contact_id
     WHERE l.date BETWEEN ? AND ?
     ORDER BY l.date, l.entry_id`, p.from, p.to);
  const figures: BasFigures = { G1: 0, G2: 0, G3: 0, G4: 0, G10: 0, G11: 0, '1A': 0, '1B': 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    const { g, tax } = basLabelsFor(r.kind, r.taxCode as TaxCode);
    for (const label of g) figures[label as keyof BasFigures] += r.gross;
    if (tax) figures[tax] += r.tax;
    if (g.length || tax) detail.push({ ...r, labels: [...g, ...(tax ? [tax] : [])] });
  }
  // W4: tax kept back from suppliers who gave no ABN, when it was kept back.
  const w4 = one<{ t: number }>(db,
    `SELECT COALESCE(SUM(e.amount), 0) AS t FROM entries e JOIN accounts a ON a.id = e.account_id
     WHERE a.holds = 'no-abn' AND e.kind = 'expense' AND e.date BETWEEN ? AND ?`, p.from, p.to)!.t;
  if (w4) figures.W4 = w4;
  return { figures, detail, untagged };
}

// ---- US -----------------------------------------------------------------------

/**
 * US sales tax collected over a period: taxable sales (before tax), sales
 * with no tax charged, and the tax itself. Copy it into the state's return.
 */
export function salesTaxReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const view = p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash';
  // A payment on an invoice is at the invoice's rate; a sale entered straight in, at its own.
  const rows = all<any>(db,
    `SELECT l.entry_id AS entryId, l.invoice_id AS invoiceId, l.date, l.gross, l.tax, l.tax_code AS taxCode,
            l.memo, c.name AS categoryName, ct.name AS contactName, ct.state AS contactState,
            CASE WHEN l.invoice_id IS NOT NULL THEN i.tax_rate_id ELSE e.tax_rate_id END AS taxRateId
     FROM ${view} l
     LEFT JOIN categories c ON c.id = l.category_id
     LEFT JOIN contacts ct ON ct.id = l.contact_id
     LEFT JOIN invoices i ON i.id = l.invoice_id
     LEFT JOIN entries e ON e.id = l.entry_id
     WHERE l.kind = 'income' AND l.date BETWEEN ? AND ? AND COALESCE(l.tax_code, '') <> 'NTR'
     ORDER BY l.date, l.entry_id`, p.from, p.to);
  const settings = getSettings();
  const rates = new Map(all<any>(db, 'SELECT id, name, state, rate_ppm AS ratePpm FROM tax_rates').map((r) => [r.id, r]));
  const own = { id: null, name: settings.taxRateName || 'Your rate', state: settings.homeState || null, ratePpm: settings.taxRatePpm };
  const totals = { taxableSales: 0, nonTaxableSales: 0, taxCollected: 0 };
  const byRate = new Map<number | null, { id: number | null; name: string; state: string | null; ratePpm: number; taxableSales: number; taxCollected: number }>();
  let untagged = 0;
  for (const r of rows) {
    if (r.taxCode === 'TAX') {
      totals.taxableSales += r.gross - r.tax;
      totals.taxCollected += r.tax;
      const rate = rates.get(r.taxRateId) ?? own;
      const g = byRate.get(rate.id) ?? { ...rate, taxableSales: 0, taxCollected: 0 };
      g.taxableSales += r.gross - r.tax;
      g.taxCollected += r.tax;
      byRate.set(rate.id, g);
      r.taxRateName = rate.name;
    } else {
      totals.nonTaxableSales += r.gross;
      if (!r.taxCode) untagged++;
    }
  }
  return {
    totals: { ...totals, totalSales: totals.taxableSales + totals.nonTaxableSales },
    byRate: [...byRate.values()].sort((a, b) => (a.state ?? '').localeCompare(b.state ?? '') || a.name.localeCompare(b.name)),
    detail: rows,
    untagged,
  };
}

/**
 * Profit & Loss grouped by Schedule C line. Categories with no line are
 * listed so they can be mapped; meals show the deductible half. Credit notes
 * on gross receipts show as returns and allowances (line 2), and Part III
 * works out cost of goods sold from the inventory typed in for the year.
 */
export function scheduleCReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const lineOf = new Map(all<any>(db, 'SELECT id, report_line FROM categories').map((c) => [c.id, c.report_line as string | null]));
  const { byCategory } = summarise({ from: p.from, to: p.to, basis: p.basis });
  // Numbered as in the tax year the range ends in.
  const { year, status } = scheduleCFor(p.to);
  const keyed = new Map(year.lines.map((l) => [l.key, l]));
  type Row = { key: string; line: string; label: string; kind: 'income' | 'expense'; part: 'I' | 'II' | 'III'; total: number; deductible: number; categories: { id: number; name: string; total: number }[] };
  const lines = new Map<string, Row>();
  const unmapped: { id: number; name: string; kind: 'income' | 'expense'; total: number }[] = [];
  for (const r of byCategory as any[]) {
    // Gains on business property sold (the asset register) go on Form 4797.
    if (lineOf.get(r.id) === 'form-4797') continue;
    // A line this year doesn't have goes on the one it was part of then.
    const key = lineOf.get(r.id) ?? '';
    const def = keyed.get(year.folds?.[key] ?? key);
    if (!def || def.kind !== r.kind) {
      unmapped.push({ id: r.id, name: r.name, kind: r.kind, total: r.total });
      continue;
    }
    const row = lines.get(def.key) ?? { key: def.key, line: def.line, label: def.label, kind: def.kind, part: partOf(def), total: 0, deductible: 0, categories: [] };
    row.total += r.total;
    row.deductible = Math.round((row.total * (def.deductiblePct ?? 100)) / 100);
    row.categories.push({ id: r.id, name: r.name, total: r.total });
    lines.set(def.key, row);
  }
  const ordered = year.lines.map((l) => lines.get(l.key)).filter((l) => !!l);
  const sum = (part: Row['part'], key?: string) =>
    ordered.filter((l) => l.part === part && (!key || l.key === key)).reduce((t, l) => t + l.deductible, 0);

  // Line 2: credit notes against gross receipts, already netted off line 1's categories.
  const view = p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash';
  const receiptCats = [...lineOf].filter(([, k]) => k === 'gross-receipts').map(([id]) => id);
  const returns = receiptCats.length
    ? -(one<{ t: number }>(db,
        `SELECT COALESCE(SUM(l.gross - l.tax), 0) AS t FROM ${view} l JOIN invoices d ON d.id = l.invoice_id
         WHERE d.doc_type = 'credit' AND l.kind = 'income' AND l.date BETWEEN ? AND ?
           AND l.category_id IN (${receiptCats.map(Number).join(',')})`, p.from, p.to)?.t ?? 0)
    : 0;

  // Part III. Opening inventory is what was on hand the day before the range starts.
  const inventory = inventoryValues();
  const openingInventory = inventory[dayBefore(p.from)] ?? 0;
  const closingInventory = inventory[p.to] ?? 0;
  const costOfGoodsSold = openingInventory + sum('III') - closingInventory;

  // Line 9: the standard mileage rate replaces actual car costs; parking and tolls go on top of either.
  const inputs = yearInputs(Number(p.to.slice(0, 4)));
  const miles = mileageBetween(p.from, p.to);
  const method: 'mileage' | 'actual' = (inputs.vehicleMethod ?? (miles.milesTenths > 0 ? 'rate' : 'actual')) === 'rate' ? 'mileage' : 'actual';
  const car = lines.get('car-truck');
  const parking = lines.get('parking-tolls');
  const notDeducted = method === 'mileage' ? car?.categories ?? [] : [];
  if (car || parking || (method === 'mileage' && miles.deduction)) {
    const row: Row = {
      key: 'car-truck', line: keyed.get('car-truck')!.line, label: keyed.get('car-truck')!.label, kind: 'expense', part: 'II',
      total: 0, deductible: 0, categories: [...(method === 'actual' ? car?.categories ?? [] : []), ...(parking?.categories ?? [])],
    };
    row.total = (method === 'mileage' ? miles.deduction : car?.total ?? 0) + (parking?.total ?? 0);
    row.deductible = row.total;
    const at = ordered.findIndex((l) => l.key === 'car-truck' || l.key === 'parking-tolls');
    const kept = ordered.filter((l) => l.key !== 'car-truck' && l.key !== 'parking-tolls');
    const place = at < 0 ? kept.findIndex((l) => l.part === 'II' && Number.parseInt(l.line) > 9) : at;
    kept.splice(place < 0 ? kept.length : place, 0, row);
    ordered.splice(0, ordered.length, ...kept);
  }

  const grossReceipts = sum('I', 'gross-receipts') + returns;
  const netReceipts = grossReceipts - returns;
  const grossProfit = netReceipts - costOfGoodsSold;
  const grossIncome = grossProfit + sum('I') - sum('I', 'gross-receipts');
  const totalExpenses = sum('II');
  const tentativeProfit = grossIncome - totalExpenses;
  // Line 30, simplified method: a share of the year's amount for a shorter range, and never more than the profit.
  const yearDays = daysIn(`${p.to.slice(0, 4)}-01-01`, `${p.to.slice(0, 4)}-12-31`);
  const share = Math.min(1, daysIn(p.from, p.to) / yearDays);
  const homeOfficeFull = homeOfficeDeduction(inputs.homeOfficeSqFt ?? 0, Number(p.to.slice(0, 4)));
  const homeOffice = Math.min(Math.round(homeOfficeFull * share), Math.max(0, tentativeProfit));
  return {
    lines: ordered,
    unmapped,
    partI: { grossReceipts, returns, netReceipts, costOfGoodsSold, grossProfit },
    partIII: {
      // Shown when there's anything to show.
      used: ordered.some((l) => l.part === 'III') || !!openingInventory || !!closingInventory,
      openingInventory,
      closingInventory,
      openingDate: dayBefore(p.from),
    },
    vehicle: { method, milesTenths: miles.milesTenths, mileageDeduction: miles.deduction, notDeducted },
    homeOffice: { sqFt: inputs.homeOfficeSqFt ?? 0, full: homeOfficeFull, deduction: homeOffice, limited: homeOffice < Math.round(homeOfficeFull * share) },
    totals: { grossIncome, totalExpenses, tentativeProfit, homeOffice, netProfit: tentativeProfit - homeOffice },
    rules: { id: year.id, name: year.name, checkedAgainst: year.checkedAgainst, checkedUntil: year.checkedUntil, status },
  };
}

function daysIn(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Inventory on hand at the end of a day, in cents, keyed by date (Schedule C lines 35 and 41). */
function inventoryValues(): Record<string, number> {
  try {
    const v = JSON.parse(metaValue('schedule_c_inventory') ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Sets (or, with null, clears) the inventory on hand at the end of `date`. */
export function setInventory(p: { date: string; amount: number | null }) {
  if (!DATE.test(p.date)) throw new Error('Pick a date.');
  if (p.amount !== null && (!Number.isInteger(p.amount) || p.amount < 0)) throw new Error("Inventory can't be negative.");
  const values = inventoryValues();
  if (p.amount) values[p.date] = p.amount;
  else delete values[p.date];
  run(getBooks().db, 'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', 'schedule_c_inventory', JSON.stringify(values));
  return true;
}

function dayBefore(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// ---- AU and NZ: the business income summary ------------------------------------

/**
 * Australia's business schedule (P8) or New Zealand's IR10 from the
 * categories' lines, with cost of sales from the stock on hand, the car
 * (the km rate from the trip log, or actual costs at the business share) and
 * working from home. For the income year the range ends in.
 */
export function incomeReturnReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const settings = getSettings();
  const ret = incomeReturnFor(settings.country);
  if (!ret) throw new Error('This is for Australian and New Zealand books.');
  const { db } = getBooks();
  const lineOf = new Map(all<any>(db, 'SELECT id, report_line FROM categories').map((c) => [c.id, c.report_line as string | null]));
  const { byCategory } = summarise({ from: p.from, to: p.to, basis: p.basis });
  const keyed = new Map(ret.lines.map((l) => [l.key, l]));
  type Row = { key: string; code: string; label: string; kind: 'income' | 'expense'; costOfSales: boolean; total: number; categories: { id: number; name: string; total: number }[]; notes: string[] };
  const rows = new Map<string, Row>();
  const unmapped: { id: number; name: string; kind: 'income' | 'expense'; total: number }[] = [];
  const add = (key: string, amount: number, cat?: { id: number; name: string; total: number }, note?: string) => {
    const def = keyed.get(key)!;
    const row = rows.get(key) ?? { key, code: def.code, label: def.label, kind: def.kind, costOfSales: !!def.costOfSales, total: 0, categories: [], notes: [] };
    row.total += amount;
    if (cat) row.categories.push(cat);
    if (note) row.notes.push(note);
    rows.set(key, row);
  };
  const carCats: { id: number; name: string; total: number }[] = [];
  for (const r of byCategory as any[]) {
    let key = lineOf.get(r.id) ?? '';
    const def = keyed.get(key);
    if (!def || def.kind !== r.kind) {
      unmapped.push({ id: r.id, name: r.name, kind: r.kind, total: r.total });
      key = ret.defaults[r.kind as 'income' | 'expense'];
    }
    if (key === ret.carKey) carCats.push({ id: r.id, name: r.name, total: r.total });
    else add(key, r.total, { id: r.id, name: r.name, total: r.total });
  }

  // The car: the km rate from the trip log replaces running costs; otherwise actual costs at the business share.
  const year = incomeYearOf(p.to, settings.fiscalYearStart);
  const car = carYear(year);
  const yearShare = Math.min(1, daysIn(p.from, p.to) / daysIn(car.from, car.to));
  const carCosts = carCats.reduce((t, c) => t + c.total, 0);
  const pct = car.businessPct ?? 100;
  let carTotal = 0;
  if (car.method === 'rate') {
    carTotal = Math.round(car.claim.deduction * yearShare);
    const unit = distanceUnit(settings.country) === 'mi' ? 'miles' : 'km';
    const rateLabel = settings.country === 'AU' ? 'cents per km' : settings.country === 'GB' ? 'HMRC mileage' : 'kilometre';
    if (carTotal) add(ret.carKey, carTotal, undefined, `${(car.claim.claimedTenths / 10).toLocaleString('en')} ${unit} at the ${rateLabel} rate${car.claim.capped ? ' (the 5,000 km most)' : ''}`);
  } else if (carCosts) {
    carTotal = Math.round((carCosts * pct) / 100);
    add(ret.carKey, carTotal, undefined, car.businessPct == null ? 'All of it: no business share set' : `${pct}% business use of ${carCats.map((c) => c.name).join(', ')}`);
  }

  // Working from home.
  const inputs = car.inputs;
  let homeOffice = 0;
  let homeNote = '';
  if (settings.country === 'AU' && inputs.homeOfficeHours) {
    const { rules } = auTaxYear(year);
    homeOffice = Math.round((inputs.homeOfficeHours * rules.wfhPerHour) / 10 * yearShare);
    homeNote = `Working from home: ${inputs.homeOfficeHours} hours at ${rules.wfhPerHour / 10}c (fixed rate method)`;
  } else if (settings.country === 'NZ' && inputs.homeOfficeArea && inputs.homeArea) {
    const { rules } = nzTaxYear(year);
    const share = inputs.homeOfficeArea / inputs.homeArea;
    homeOffice = Math.round((inputs.homeOfficeArea * rules.homeOfficePerSqm + (inputs.premisesCosts ?? 0) * share) * yearShare);
    homeNote = `Home office: ${inputs.homeOfficeArea} m² of ${inputs.homeArea} m² (${Math.round(share * 1000) / 10}%), square metre rate`;
  } else if (settings.country === 'GB' && inputs.homeOfficeHours) {
    const wfh = ukSimplifiedWfh(inputs.homeOfficeHours, year);
    homeOffice = Math.round(wfh.deduction * yearShare);
    if (homeOffice) homeNote = `Working from home: simplified flat rate (£${(wfh.monthlyPence / 100).toFixed(0)}/month)`;
  } else if (settings.country === 'CA' && inputs.homeOfficeArea && inputs.homeArea && inputs.premisesCosts) {
    const share = inputs.homeOfficeArea / inputs.homeArea;
    homeOffice = Math.round(inputs.premisesCosts * share * yearShare);
    homeNote = `Business-use-of-home: ${Math.round(share * 1000) / 10}% of premises costs`;
  }
  if (homeOffice) add(ret.homeOfficeKey, homeOffice, undefined, homeNote);

  const ordered = ret.lines.map((l) => rows.get(l.key)).filter((r) => !!r);
  const inventory = inventoryValues();
  const openingStock = inventory[dayBefore(p.from)] ?? 0;
  const closingStock = inventory[p.to] ?? 0;
  const purchases = ordered.filter((r) => r.costOfSales).reduce((t, r) => t + r.total, 0);
  const costOfSales = openingStock + purchases - closingStock;
  const income = ordered.filter((r) => r.kind === 'income').reduce((t, r) => t + r.total, 0);
  const expenses = ordered.filter((r) => r.kind === 'expense' && !r.costOfSales).reduce((t, r) => t + r.total, 0);
  return {
    country: ret.country,
    title: ret.title,
    source: ret.source,
    checked: ret.checked,
    year,
    lines: ordered,
    unmapped,
    stock: { opening: openingStock, closing: closingStock, openingDate: dayBefore(p.from), purchases, costOfSales },
    car: { method: car.method, distanceTenths: car.distanceTenths, claim: car.claim, businessPct: car.businessPct, costs: carCosts, notDeducted: car.method === 'rate' ? carCats : [], total: carTotal },
    homeOffice,
    totals: { income, costOfSales, grossProfit: income - costOfSales, expenses, net: income - costOfSales - expenses },
  };
}

// ---- NZ -----------------------------------------------------------------------

/** GST return Boxes 5, 6 and 11 in cents, plus every row that fed them. */
export function nzGstReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const view = p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash';
  const rows = all<any>(db,
    `SELECT l.entry_id AS entryId, l.invoice_id AS invoiceId, l.date, l.kind, l.gross, l.tax, l.tax_code AS taxCode,
            l.memo, c.name AS categoryName, ct.name AS contactName
     FROM ${view} l
     LEFT JOIN categories c ON c.id = l.category_id
     LEFT JOIN contacts ct ON ct.id = l.contact_id
     WHERE l.date BETWEEN ? AND ?
     ORDER BY l.date, l.entry_id`, p.from, p.to);
  const figures: ReturnFigures = { '5': 0, '6': 0, '11': 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    const boxes = nzBoxesFor(r.kind, r.taxCode as TaxCode);
    for (const b of boxes) figures[b] += r.gross;
    if (boxes.length) detail.push({ ...r, labels: boxes });
  }
  // What private-use and entertainment adjustments are worked out from.
  const context: AdjustmentContext = {
    period: claimedByCategory(view, p.from, p.to),
    yearToDate: claimedByCategory(view, yearStart(p.to), p.to),
  };
  return { figures, detail, untagged, context };
}

/**
 * India: the summary behind GSTR-1 and GSTR-3B. GST falls due when the invoice
 * is issued for services, so this always reads the accrual ledger, whatever the
 * basis. Both sales and purchases split into CGST+SGST (intra-state) or IGST
 * (inter-state / imports) using place of supply or the contact's state/GSTIN.
 * Reverse-charge purchases ('RC') self-assess GST into Table 3.1(d) and Table 4(A)(3).
 */
export function inGstReport(p: { from: string; to: string }) {
  range(p.from, p.to);
  const settings = getSettings();
  const home = settings.homeState || gstinState(settings.taxId);
  const rows = all<any>(getBooks().db,
    `SELECT l.entry_id AS entryId, l.invoice_id AS invoiceId, l.date, l.kind, l.gross, l.tax, l.tax_code AS taxCode,
            l.memo, c.name AS categoryName, ct.name AS contactName,
            i.place_of_supply AS place, ct.state AS contactState, ct.tin AS contactTin, ct.country AS contactCountry,
            e.tax_rate_ppm AS entryRate
     FROM ledger_accrual l
     LEFT JOIN categories c ON c.id = l.category_id
     LEFT JOIN contacts ct ON ct.id = l.contact_id
     LEFT JOIN invoices i ON i.id = l.invoice_id
     LEFT JOIN entries e ON e.id = l.entry_id
     WHERE l.date BETWEEN ? AND ?
     ORDER BY l.date, l.entry_id`, p.from, p.to);
  const figures: ReturnFigures = {
    taxable: 0, zero: 0, exempt: 0, igst: 0, cgst: 0, sgst: 0,
    purchases: 0, itc: 0, itcIgst: 0, itcCgst: 0, itcSgst: 0, rcmTax: 0,
  };
  const detail = [];
  let untagged = 0;
  let local = 0;
  let localItc = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    const net = r.gross - r.tax;
    if (r.taxCode === 'NTR') continue;
    let label: string;
    if (r.kind === 'expense') {
      const supplierState = r.place || r.contactState || gstinState(r.contactTin);
      const isForeign = r.contactCountry && r.contactCountry !== 'IN';
      const isIntra = !isForeign && (!supplierState || gstSplit(supplierState, home) === 'intra');
      if (r.taxCode === 'RC') {
        const rate = r.entryRate ?? settings.taxRatePpm;
        const rcTax = Math.round((net * rate) / 1_000_000);
        label = 'RCM';
        figures.purchases += net;
        figures.rcmTax += rcTax;
        figures.itc += rcTax;
        if (isIntra) localItc += rcTax;
        else figures.itcIgst += rcTax;
        detail.push({ ...r, tax: rcTax, labels: ['RCM', 'Credits'] });
        continue;
      }
      if (r.taxCode !== 'GST') continue;
      label = 'Credits';
      figures.purchases += net;
      figures.itc += r.tax;
      if (isIntra) localItc += r.tax;
      else figures.itcIgst += r.tax;
    } else if (r.taxCode === 'ZER') {
      label = 'Zero-rated';
      figures.zero += net;
    } else if (r.taxCode === 'EXE') {
      label = 'Exempt';
      figures.exempt += net;
    } else {
      label = 'Taxable';
      figures.taxable += net;
      // Income entered without an invoice has no place of supply: it's taken as local.
      if (r.invoiceId === null || gstSplit(r.place, home) === 'intra') local += r.tax;
      else figures.igst += r.tax;
    }
    detail.push({ ...r, labels: [label] });
  }
  // Split once, on the total: income without an invoice can leave an odd paisa.
  figures.cgst = Math.round(local / 2);
  figures.sgst = local - figures.cgst;
  figures.itcCgst = Math.round(localItc / 2);
  figures.itcSgst = localItc - figures.itcCgst;
  return { figures, detail, untagged, context: null, byRate: gstByRate(p.from, p.to, settings.taxRatePpm) };
}

/** India: structured GSTR-1 tables and GST Offline Tool JSON for a return period. */
export function gstr1Report(p: { from: string; to: string }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const settings = getSettings();
  const homeState = settings.homeState || gstinState(settings.taxId);
  const invRows = all<any>(db,
    `SELECT i.id, i.doc_type AS docType, i.number, i.issue_date AS date, i.total,
            i.place_of_supply AS place, i.export_mode AS exportMode,
            ct.name AS customerName, ct.tin AS customerGstin,
            src.number AS origNumber, src.issue_date AS origDate
     FROM invoices i
     LEFT JOIN contacts ct ON ct.id = i.contact_id
     LEFT JOIN invoices src ON src.id = i.source_id
     WHERE i.status = 'sent' AND i.doc_type IN ('invoice', 'credit')
       AND i.issue_date BETWEEN ? AND ?
     ORDER BY i.issue_date, i.id`, p.from, p.to);
  const docs: Gstr1DocInput[] = invRows.map((inv) => {
    const lines = all<any>(db,
      `SELECT hsn, qty_milli AS qtyMilli, COALESCE(tax_rate_ppm, ?) AS ratePpm, net AS taxable, tax, tax_code AS taxCode
       FROM invoice_lines WHERE invoice_id = ? ORDER BY sort, id`,
      settings.taxRatePpm, inv.id);
    return {
      docType: inv.docType,
      number: inv.number,
      date: inv.date,
      total: inv.total,
      place: inv.place,
      customerGstin: inv.customerGstin,
      customerName: inv.customerName ?? '',
      exportMode: inv.exportMode,
      origNumber: inv.origNumber,
      origDate: inv.origDate,
      lines,
    };
  });
  const fp = `${p.to.slice(5, 7)}${p.to.slice(0, 4)}`;
  return buildGstr1({ gstin: settings.taxId, fp, homeState, docs });
}

/** India: TDS deducted by clients (client-wht holding account) for Form 26AS / AIS reconciliation. */
export function inTdsReport(p: { from: string; to: string }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const rows = all<any>(db,
    `SELECT e.id, e.date, e.amount, e.memo, e.invoice_id AS invoiceId,
            i.number AS invoiceNumber, i.net AS invoiceSubtotal, i.total AS invoiceTotal,
            ct.id AS contactId, COALESCE(ct.name, 'Unknown client') AS contactName, ct.tin AS gstin
     FROM entries e
     JOIN accounts a ON a.id = e.account_id AND a.holds = 'client-wht'
     LEFT JOIN invoices i ON i.id = e.invoice_id
     LEFT JOIN contacts ct ON ct.id = COALESCE(e.contact_id, i.contact_id)
     WHERE e.date BETWEEN ? AND ?
     ORDER BY e.date, e.id`, p.from, p.to);
  const byClient = new Map<string, { contactId: number | null; contactName: string; gstin: string | null; count: number; tdsTotal: number; invoiceTotal: number }>();
  let total = 0;
  for (const r of rows) {
    total += r.amount;
    const key = r.contactId ? String(r.contactId) : r.contactName;
    const cur = byClient.get(key) ?? { contactId: r.contactId, contactName: r.contactName, gstin: r.gstin, count: 0, tdsTotal: 0, invoiceTotal: 0 };
    cur.count++;
    cur.tdsTotal += r.amount;
    cur.invoiceTotal += r.invoiceTotal ?? 0;
    byClient.set(key, cur);
  }
  return {
    from: p.from,
    to: p.to,
    total,
    byClient: [...byClient.values()].sort((a, b) => b.tdsTotal - a.tdsTotal),
    entries: rows,
  };
}

/** India: Section 44ADA presumptive taxation summary (50% profit for specified professionals). */
export function in44adaReport(p: { year: number }) {
  const { from, to } = incomeYearRange(p.year, '04-01');
  const cash = profitAndLoss({ from, to, basis: 'cash' });
  const accrual = profitAndLoss({ from, to, basis: 'accrual' });
  const grossReceipts = accrual.totals.income;
  const cashReceipts = cash.totals.income;
  const actualProfit = accrual.totals.net;
  const presumptiveProfit = Math.round(grossReceipts * 0.5);
  // Limits in paise: Rs 50 lakh standard, Rs 75 lakh when cash receipts <= 5% of total receipts.
  const limitStandard = 500_000_000;
  const limitDigital = 750_000_000;
  const fyStartYear = Number(from.slice(0, 4));
  return {
    year: p.year,
    from,
    to,
    grossReceipts,
    cashReceipts,
    actualProfit,
    presumptiveProfit,
    limitStandard,
    limitDigital,
    eligibleStandard: grossReceipts <= limitStandard,
    eligibleDigital: grossReceipts <= limitDigital,
    advanceTaxDates: [
      { label: 'Q1 (15% cumulative)', due: `${fyStartYear}-06-15`, pct: 15 },
      { label: 'Q2 (45% cumulative)', due: `${fyStartYear}-09-15`, pct: 45 },
      { label: 'Q3 (75% cumulative)', due: `${fyStartYear}-12-15`, pct: 75 },
      { label: 'Q4 / 44ADA single instalment (100%)', due: `${fyStartYear + 1}-03-15`, pct: 100 },
    ],
  };
}

/**
 * Canada: the lines of the GST/HST return (accrual basis, RC4022).
 * Excludes provincial sales tax (BC/SK PST, MB RST, QC QST) from federal Lines 103/106
 * and reports provincial totals separately when provincial tax tracking is enabled.
 * Supports optional CRA Quick Method remittance calculation.
 */
export function caGstReport(p: { from: string; to: string }) {
  range(p.from, p.to);
  const { db } = getBooks();
  const settings = getSettings();
  const rows = taxLedgerRows('ledger_accrual', p.from, p.to);
  const figures: ReturnFigures = { '101': 0, '103': 0, '106': 0, purchases: 0, provCollected: 0, provCredits: 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    if (r.taxCode === 'NTR') continue;
    const net = r.gross - r.tax;
    if (r.kind === 'income') {
      figures['101'] += net;
      figures['103'] += r.tax;
      detail.push({ ...r, labels: r.tax ? ['101', '103'] : ['101'] });
    } else if (r.tax) {
      figures.purchases += net;
      figures['106'] += r.tax;
      detail.push({ ...r, labels: ['106'] });
    }
  }
  // Subtract provincial tax component from federal 103/106 and report separately.
  const docProv = all<{ kind: string; amt: number }>(db,
    `SELECT CASE i.doc_type WHEN 'bill' THEN 'expense' ELSE 'income' END AS kind,
            SUM(CASE i.doc_type WHEN 'credit' THEN -t.claimable_amount ELSE t.claimable_amount END) AS amt
     FROM doc_line_taxes t
     JOIN invoice_lines l ON l.id = t.line_id
     JOIN invoices i ON i.id = l.invoice_id
     WHERE t.agency = 'provincial' AND i.status = 'sent' AND i.doc_type IN ('invoice', 'bill', 'credit')
       AND i.issue_date BETWEEN ? AND ?
     GROUP BY kind`, p.from, p.to);
  const entryProv = all<{ kind: string; amt: number }>(db,
    `SELECT COALESCE(c.kind, e.kind) AS kind,
            SUM(CASE WHEN c.kind <> e.kind THEN -t.claimable_amount ELSE t.claimable_amount END) AS amt
     FROM entry_line_taxes t
     JOIN entries e ON e.id = t.entry_id
     LEFT JOIN entry_splits s ON s.id = t.split_id
     LEFT JOIN categories c ON c.id = COALESCE(s.category_id, e.category_id)
     WHERE t.agency = 'provincial' AND e.date BETWEEN ? AND ?
     GROUP BY COALESCE(c.kind, e.kind)`, p.from, p.to);
  for (const r of [...docProv, ...entryProv]) {
    if (r.kind === 'income') {
      figures['103'] -= r.amt;
      figures.provCollected += r.amt;
    } else {
      figures['106'] -= r.amt;
      figures.provCredits += r.amt;
    }
  }
  if (settings.caQuickMethod) {
    const ratePpm = settings.caQuickRatePpm || caDefaultQuickRatePpm(settings.homeState);
    const grossTaxable = figures['101'] + figures['103'];
    const cap = caTaxYear(Number(p.to.slice(0, 4))).rules.quickCreditCap;
    figures.quickMethod = 1;
    figures.quickRemittance = Math.round((grossTaxable * ratePpm) / 1_000_000);
    figures.quickCredit = Math.round(Math.min(Math.max(0, grossTaxable), cap) * 0.01);
  }
  return { figures, detail, untagged, context: null, byRate: gstByRate(p.from, p.to, settings.taxRatePpm) };
}

/** Canada: T4A contractor payments (Box 048, fees for services >= $500 in the calendar year). */
export function t4aReport(p: { year: number }) {
  const from = `${p.year}-01-01`;
  const to = `${p.year}-12-31`;
  const { db } = getBooks();
  const threshold = caTaxYear(p.year).rules.t4aThreshold;
  const rows = all<any>(db,
    `SELECT ct.id, ct.name, ct.legal_name AS legalName, ct.tin, ct.address, ct.email, ct.is_1099 AS flagged,
            SUM(l.gross) AS gross, SUM(l.tax) AS tax, COUNT(*) AS payments
     FROM ledger_cash l
     JOIN contacts ct ON ct.id = l.contact_id
     LEFT JOIN categories c ON c.id = l.category_id
     WHERE l.kind = 'expense' AND l.date BETWEEN ? AND ? AND COALESCE(c.class, 'pnl') = 'pnl'
     GROUP BY ct.id
     ORDER BY gross DESC`, from, to);
  const payees = rows
    .filter((r) => r.flagged)
    .map((r) => {
      const missing: string[] = [];
      if (!r.tin) missing.push('SIN or Business Number');
      if (!r.address) missing.push('address');
      return {
        id: r.id,
        name: r.name,
        legalName: r.legalName,
        tin: r.tin,
        address: r.address,
        email: r.email,
        gross: r.gross,
        tax: r.tax,
        net: r.gross - r.tax,
        payments: r.payments,
        overThreshold: r.gross >= threshold,
        missing,
      };
    });
  // Suggest unflagged vendors paid in contractor categories over the threshold.
  const contractorVendors = new Set(
    all<{ id: number }>(db,
      `SELECT DISTINCT l.contact_id AS id FROM ledger_cash l
       JOIN categories c ON c.id = l.category_id
       WHERE l.kind = 'expense' AND l.date BETWEEN ? AND ? AND l.contact_id IS NOT NULL
         AND (c.report_line = 'ca-subcontracts' OR lower(c.name) LIKE '%contract%' OR lower(c.name) LIKE '%subcontract%')`, from, to)
      .map((r) => r.id),
  );
  const suggested = rows
    .filter((r) => !r.flagged && contractorVendors.has(r.id) && r.gross >= threshold)
    .map((r) => ({ id: r.id, name: r.name, gross: r.gross, payments: r.payments }));
  return {
    year: p.year,
    from,
    to,
    threshold,
    payees,
    suggested,
    totals: {
      gross: payees.reduce((s, r) => s + r.gross, 0),
      tax: payees.reduce((s, r) => s + r.tax, 0),
      net: payees.reduce((s, r) => s + r.net, 0),
    },
  };
}

/**
 * The UK's VAT return, on the books' basis (cash for the Cash Accounting Scheme).
 * Box 6 takes every sale before VAT and Box 7 every purchase, zero-rated and
 * exempt included. Not-reportable rows stay off.
 */
export function ukVatReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const settings = getSettings();
  const rows = taxLedgerRows(p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash', p.from, p.to);
  const figures: ReturnFigures = { '1': 0, '4': 0, '6': 0, '7': 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    if (r.taxCode === 'NTR') continue;
    const net = r.gross - r.tax;
    // Overseas B2B reverse-charge purchase (HMRC Notice 700/12):
    // self-assess standard-rate VAT into both Box 1 and Box 4, and add net to both Box 6 and Box 7.
    if (r.kind === 'expense' && r.taxCode === 'RC') {
      const rcVat = Math.round((net * settings.taxRatePpm) / 1_000_000);
      figures['1'] += rcVat;
      figures['4'] += rcVat;
      figures['6'] += net;
      figures['7'] += net;
      detail.push({ ...r, tax: rcVat, labels: ['1', '4', '6', '7'] });
      continue;
    }
    const [taxBox, valueBox] = r.kind === 'income' ? ['1', '6'] : ['4', '7'];
    figures[taxBox] += r.tax;
    figures[valueBox] += net;
    detail.push({ ...r, labels: r.tax ? [taxBox, valueBox] : [valueBox] });
  }
  return { figures, detail, untagged, context: null, byRate: gstByRate(p.from, p.to, settings.taxRatePpm, p.basis) };
}

/** Singapore: IRAS GST Form F5 (accrual basis, 9% standard rate). */
export function sgGstReport(p: { from: string; to: string }) {
  range(p.from, p.to);
  const rows = taxLedgerRows('ledger_accrual', p.from, p.to);
  const figures: ReturnFigures = { '1': 0, '2': 0, '3': 0, '5': 0, '6': 0, '7': 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    if (r.taxCode === 'NTR' || r.taxCode === 'OOS') continue;
    const net = r.gross - r.tax;
    if (r.kind === 'income') {
      if (r.taxCode === 'ZER') {
        figures['2'] += net;
        detail.push({ ...r, labels: ['2'] });
      } else if (r.taxCode === 'EXE') {
        figures['3'] += net;
        detail.push({ ...r, labels: ['3'] });
      } else {
        figures['1'] += net;
        figures['6'] += r.tax;
        detail.push({ ...r, labels: r.tax ? ['1', '6'] : ['1'] });
      }
    } else if (r.taxCode === 'GST' || r.taxCode === 'ZER') {
      figures['5'] += net;
      figures['7'] += r.tax;
      detail.push({ ...r, labels: r.tax ? ['5', '7'] : ['5'] });
    }
  }
  return { figures, detail, untagged, context: null };
}

/**
 * Ireland: Revenue VAT3 return (cash or accrual basis).
 * Tracks EU B2B reverse-charge purchases ('RC': self-assessed standard-rate VAT
 * in both T1 and T2, net in ES2) and EU B2B reverse-charge sales ('RCS': net in ES1 for VIES).
 */
export function ieVatReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const settings = getSettings();
  const rows = taxLedgerRows(p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash', p.from, p.to);
  const figures: ReturnFigures = { T1: 0, T2: 0, ES1: 0, ES2: 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    if (r.taxCode === 'NTR') continue;
    const net = r.gross - r.tax;
    if (r.kind === 'expense' && r.taxCode === 'RC') {
      const rcVat = Math.round((net * settings.taxRatePpm) / 1_000_000);
      figures.T1 += rcVat;
      figures.T2 += rcVat;
      figures.ES2 += net;
      detail.push({ ...r, tax: rcVat, labels: ['T1', 'T2', 'ES2'] });
      continue;
    }
    if (r.kind === 'income' && r.taxCode === 'RCS') {
      figures.ES1 += net;
      detail.push({ ...r, labels: ['ES1'] });
      continue;
    }
    if (r.kind === 'income') {
      if (r.tax) {
        figures.T1 += r.tax;
        detail.push({ ...r, labels: ['T1'] });
      }
    } else if (r.tax) {
      figures.T2 += r.tax;
      detail.push({ ...r, labels: ['T2'] });
    }
  }
  return { figures, detail, untagged, context: null, byRate: gstByRate(p.from, p.to, settings.taxRatePpm, p.basis) };
}

/** South Africa: SARS VAT201 return (15% VAT, invoice or payments basis). */
export function zaVatReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const rows = taxLedgerRows(p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash', p.from, p.to);
  const figures: ReturnFigures = { '1': 0, '2': 0, '3': 0, '4': 0, '14': 0, '15': 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    if (r.taxCode === 'NTR') continue;
    if (r.kind === 'income') {
      if (r.taxCode === 'ZER') {
        figures['2'] += r.gross;
        detail.push({ ...r, labels: ['2'] });
      } else if (r.taxCode === 'EXE' || r.taxCode === 'OOS') {
        figures['3'] += r.gross;
        detail.push({ ...r, labels: ['3'] });
      } else {
        figures['1'] += r.gross;
        figures['4'] += r.tax;
        detail.push({ ...r, labels: ['1'] });
      }
    } else if (r.tax) {
      const box = r.taxCode === 'CAP' ? '14' : '15';
      figures[box] += r.tax;
      detail.push({ ...r, labels: [box] });
    }
  }
  return { figures, detail, untagged, context: null };
}

/** Generic / Other country tax summary for a period, on the chosen basis. */
export function genericTaxReport(p: { from: string; to: string; basis: Basis }) {
  range(p.from, p.to);
  const settings = getSettings();
  const claimable = settings.taxClaimable;
  const rows = taxLedgerRows(p.basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash', p.from, p.to);
  const figures: ReturnFigures = { taxableSales: 0, nonTaxableSales: 0, salesTax: 0, purchases: 0, purchaseTax: 0 };
  const detail = [];
  let untagged = 0;
  for (const r of rows) {
    if (!r.taxCode) {
      untagged++;
      continue;
    }
    if (r.taxCode === 'NTR') continue;
    const net = r.gross - r.tax;
    if (r.kind === 'income') {
      if (isTaxableCode(r.taxCode)) {
        figures.taxableSales += net;
        figures.salesTax += r.tax;
        detail.push({ ...r, labels: ['Sales'] });
      } else {
        figures.nonTaxableSales += net;
        detail.push({ ...r, labels: ['Non-taxable'] });
      }
    } else if (claimable && isTaxableCode(r.taxCode)) {
      figures.purchases += net;
      figures.purchaseTax += r.tax;
      detail.push({ ...r, labels: ['Purchases'] });
    }
  }
  return { figures, detail, untagged, context: null };
}

function taxLedgerRows(view: 'ledger_accrual' | 'ledger_cash', from: string, to: string) {
  return all<any>(getBooks().db,
    `SELECT l.entry_id AS entryId, l.invoice_id AS invoiceId, l.date, l.kind, l.gross, l.tax, l.tax_code AS taxCode,
            l.memo, c.name AS categoryName, ct.name AS contactName
     FROM ${view} l
     LEFT JOIN categories c ON c.id = l.category_id
     LEFT JOIN contacts ct ON ct.id = l.contact_id
     WHERE l.date BETWEEN ? AND ?
     ORDER BY l.date, l.entry_id`, from, to);
}

/** Taxable sales and purchases at each rate: for GSTR-1's rate-wise tables, and to check a return by eye. */
function gstByRate(from: string, to: string, booksRate: number, basis: Basis = 'accrual') {
  const taxableList = TAXABLE_CODES.map((c) => `'${c}'`).join(',');
  const docQuery = basis === 'accrual'
    ? `SELECT d.kind, COALESCE(l.tax_rate_ppm, i.tax_rate_ppm, ?1) AS rate, d.sign * d.net AS net, d.sign * d.tax AS tax
       FROM doc_lines d JOIN invoice_lines l ON l.id = d.line_id JOIN invoices i ON i.id = d.invoice_id
       WHERE d.doc_status = 'sent' AND d.tax_code IN (${taxableList}) AND d.issue_date BETWEEN ?2 AND ?3`
    : `SELECT d.kind, COALESCE(l.tax_rate_ppm, i.tax_rate_ppm, ?1) AS rate,
              d.sign * ((CAST(ROUND(1.0 * e.amount * d.cum_gross / d.doc_total) AS INTEGER)
                       - CAST(ROUND(1.0 * e.amount * (d.cum_gross - d.net - d.tax) / d.doc_total) AS INTEGER))
                      - (CAST(ROUND(1.0 * e.amount * d.cum_tax / d.doc_total) AS INTEGER)
                       - CAST(ROUND(1.0 * e.amount * (d.cum_tax - d.tax) / d.doc_total) AS INTEGER))) AS net,
              d.sign * (CAST(ROUND(1.0 * e.amount * d.cum_tax / d.doc_total) AS INTEGER)
                      - CAST(ROUND(1.0 * e.amount * (d.cum_tax - d.tax) / d.doc_total) AS INTEGER)) AS tax
       FROM entries e
       JOIN doc_lines d ON d.invoice_id = e.invoice_id
       JOIN invoice_lines l ON l.id = d.line_id
       JOIN invoices i ON i.id = d.invoice_id
       WHERE d.doc_total > 0 AND d.tax_code IN (${taxableList}) AND e.date BETWEEN ?2 AND ?3`;
  const rows = all<{ kind: string; ratePpm: number; net: number; tax: number }>(getBooks().db,
    `SELECT kind, rate AS ratePpm, SUM(net) AS net, SUM(tax) AS tax FROM (
       -- A refund counts against its category's side.
       SELECT COALESCE(c.kind, e.kind) AS kind, COALESCE(e.tax_rate_ppm, ?1) AS rate,
              CASE WHEN c.kind <> e.kind THEN -1 ELSE 1 END * (e.amount - e.tax_amount) AS net,
              CASE WHEN c.kind <> e.kind THEN -1 ELSE 1 END * e.tax_amount AS tax
       FROM entry_lines e LEFT JOIN categories c ON c.id = e.category_id
       WHERE e.tax_code IN (${taxableList}) AND e.date BETWEEN ?2 AND ?3
       UNION ALL
       ${docQuery}
     ) GROUP BY kind, rate`, booksRate, from, to);
  const out = new Map<number, { ratePpm: number; sales: number; salesTax: number; purchases: number; credit: number }>();
  for (const r of rows) {
    const row = out.get(r.ratePpm) ?? { ratePpm: r.ratePpm, sales: 0, salesTax: 0, purchases: 0, credit: 0 };
    if (r.kind === 'income') (row.sales += r.net), (row.salesTax += r.tax);
    else (row.purchases += r.net), (row.credit += r.tax);
    out.set(r.ratePpm, row);
  }
  return [...out.values()].sort((a, b) => a.ratePpm - b.ratePpm);
}

/** GST-inclusive purchases in Box 11, per category. */
function claimedByCategory(view: string, from: string, to: string) {
  const out: Record<number, number> = {};
  for (const r of all<any>(getBooks().db,
    `SELECT category_id AS id, SUM(gross) AS gross FROM ${view}
     WHERE kind = 'expense' AND tax_code = 'GST' AND category_id IS NOT NULL AND date BETWEEN ? AND ?
     GROUP BY category_id`, from, to)) out[r.id] = r.gross;
  return out;
}

/** The first day of the financial year that `date` falls in. */
function yearStart(date: string) {
  const start = `${date.slice(0, 4)}-${getSettings().fiscalYearStart}`;
  return start <= date ? start : `${Number(date.slice(0, 4)) - 1}-${getSettings().fiscalYearStart}`;
}

// ---- tax returns --------------------------------------------------------------
// The BAS (AU) and GST return (NZ) share one table and one lodge-and-lock flow.

/** The return these books prepare, or an error where there isn't one. */
function returnKind(): ReturnKind {
  const report = booksProfile().tax?.report;
  if (!isReturnKind(report)) throw new Error("These books don't prepare a tax return.");
  return report;
}

/** The figures for the books' own return. */
export function taxReturnReport(p: { from: string; to: string; basis: Basis }) {
  const kind = returnKind();
  if (kind === 'bas') {
    const r = basReport(p);
    return { kind, figures: r.figures as unknown as ReturnFigures, detail: r.detail, untagged: r.untagged, context: null };
  }
  if (kind === 'in-gst') return { kind, ...inGstReport(p) };
  if (kind === 'ca-gst') return { kind, ...caGstReport(p) };
  if (kind === 'uk-vat') return { kind, ...ukVatReport(p) };
  if (kind === 'sg-gst') return { kind, ...sgGstReport(p) };
  if (kind === 'ie-vat') return { kind, ...ieVatReport(p) };
  if (kind === 'za-vat') return { kind, ...zaVatReport(p) };
  if (kind === 'us-sales-tax') {
    const r = salesTaxReport(p);
    return {
      kind,
      figures: {
        totalSales: r.totals.totalSales,
        taxableSales: r.totals.taxableSales,
        nonTaxableSales: r.totals.nonTaxableSales,
        taxCollected: r.totals.taxCollected,
      } as ReturnFigures,
      detail: r.detail.map((d) => ({ ...d, kind: 'income' as const, labels: [d.taxCode] })),
      untagged: r.untagged,
      context: null,
    };
  }
  if (kind === 'generic-tax') return { kind, ...genericTaxReport(p) };
  return { kind, ...nzGstReport(p) };
}

export function listTaxReturns() {
  return all(getBooks().db,
    `SELECT id, period_start AS periodStart, period_end AS periodEnd, basis, figures, inputs, adjustments, rules, status,
            lodged_at AS lodgedAt, created_at AS createdAt
     FROM tax_returns ORDER BY period_start DESC`,
  ).map((r: any) => ({ ...r, figures: JSON.parse(r.figures), inputs: JSON.parse(r.inputs), adjustments: JSON.parse(r.adjustments) }));
}

export function saveTaxReturn(p: {
  periodStart: string;
  periodEnd: string;
  basis: Basis;
  inputs?: ReturnInputs;
  adjustments?: Adjustment[];
  lodge?: boolean;
  /** The person has checked figures worked out with rules this version hasn't been checked for. */
  acknowledged?: boolean;
}) {
  range(p.periodStart, p.periodEnd);
  const { rules, status: ruleStatus } = rulesFor(returnKind(), p.periodEnd);
  const form = rules.form;
  if (p.lodge && ruleStatus !== 'checked' && !p.acknowledged) {
    throw new Error(`This version of Tiny Tally hasn't been checked against the ${form.short} rules for this period. Update the app, or check the figures yourself before lodging.`);
  }
  const { db } = getBooks();
  const existing = one<any>(db, 'SELECT * FROM tax_returns WHERE period_start = ? AND period_end = ?', p.periodStart, p.periodEnd);
  if (existing?.status === 'lodged') throw new Error(`This ${form.short} is already lodged. Reopen it to make changes.`);
  const overlap = one<any>(db,
    `SELECT period_start, period_end FROM tax_returns
     WHERE status = 'lodged' AND period_start <= ? AND period_end >= ? AND NOT (period_start = ? AND period_end = ?)`,
    p.periodEnd, p.periodStart, p.periodStart, p.periodEnd);
  if (overlap) throw new Error(`This overlaps a lodged ${form.short} (${overlap.period_start} to ${overlap.period_end}).`);
  // Only the form's own boxes, never negative.
  const inputs: ReturnInputs = {};
  for (const { key, label } of form.inputs) {
    const n = Math.round(Number(p.inputs?.[key]) || 0);
    if (n < 0) throw new Error(`${label} can't be negative.`);
    inputs[key] = n;
  }
  const { figures, context } = taxReturnReport({ from: p.periodStart, to: p.periodEnd, basis: p.basis });
  // Adjustments are kept with the GST each came to, and total into Boxes 9 and 13.
  const adjustments = form.adjustments ? cleanAdjustments(p.adjustments ?? [], form.adjustments).map((a) => ({ ...a, gst: adjustmentGst(a, context!) })) : [];
  if (form.adjustments) Object.assign(inputs, adjustmentTotals(adjustments, context!));
  const status = p.lodge ? 'lodged' : 'draft';
  db.transaction(() => {
    if (existing) {
      run(db,
        `UPDATE tax_returns SET basis = ?, figures = ?, inputs = ?, adjustments = ?, rules = ?, status = ?,
           lodged_at = CASE WHEN ? = 'lodged' THEN datetime('now') END WHERE id = ?`,
        p.basis, JSON.stringify(figures), JSON.stringify(inputs), JSON.stringify(adjustments), rules.id, status, status, existing.id);
    } else {
      run(db,
        `INSERT INTO tax_returns (period_start, period_end, basis, figures, inputs, adjustments, rules, status, lodged_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'lodged' THEN datetime('now') END)`,
        p.periodStart, p.periodEnd, p.basis, JSON.stringify(figures), JSON.stringify(inputs), JSON.stringify(adjustments), rules.id, status, status);
    }
  })();
  if (p.lodge) refreshLockDate();
  return true;
}

/** Only the form's own adjustment types, with sane amounts and an existing category. */
function cleanAdjustments(list: Adjustment[], defs: AdjustmentDef[]): Adjustment[] {
  const { db } = getBooks();
  return list.map((a, i) => {
    const def = defs.find((d) => d.type === a?.type);
    const n = i + 1;
    if (!def) throw new Error(`Adjustment ${n}: choose what kind of adjustment it is.`);
    const description = String(a.description ?? '').trim().slice(0, 200);
    if (def.how === 'percent') {
      const categoryId = Number(a.categoryId);
      if (!one(db, 'SELECT id FROM categories WHERE id = ?', categoryId)) throw new Error(`Adjustment ${n}: choose a category.`);
      const percent = def.fixedPercent ?? Math.round(Number(a.percent) * 100) / 100;
      if (!(percent > 0 && percent <= 100)) throw new Error(`Adjustment ${n}: enter a percentage between 0 and 100.`);
      return { type: def.type, description, categoryId, percent };
    }
    const amount = Math.round(Number(a.amount));
    if (!(amount > 0)) throw new Error(`Adjustment ${n}: enter an amount.`);
    return { type: def.type, description, amount };
  });
}

export function reopenTaxReturn(id: number) {
  run(getBooks().db, "UPDATE tax_returns SET status = 'draft', lodged_at = NULL WHERE id = ?", id);
  refreshLockDate();
  return true;
}

export function deleteTaxReturn(id: number) {
  const { db } = getBooks();
  const r = one<any>(db, 'SELECT status FROM tax_returns WHERE id = ?', id);
  if (r?.status === 'lodged') throw new Error('Reopen a lodged return before deleting it.');
  run(db, 'DELETE FROM tax_returns WHERE id = ?', id);
  return true;
}

/** The lock date follows the latest lodged return (or clears when none are lodged). */
function refreshLockDate() {
  const { db } = getBooks();
  const latest = one<{ d: string | null }>(db, "SELECT MAX(period_end) AS d FROM tax_returns WHERE status = 'lodged'")!.d;
  updateSettings({ lockDate: latest });
  return getSettings().lockDate;
}
