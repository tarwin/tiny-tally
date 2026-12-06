// Unified dashboard deadlines and tax registration threshold checks across all
// supported countries (AU, NZ, US, GB, CA, IN).
import { all, getBooks, one } from './db';
import { booksProfile, getSettings } from './settings';
import { paygInstalments, provisionalTax, type Deadline } from './auNzTax';
import { estimatedTax } from './usTax';
import { yearInputs } from './taxYear';
import { auTaxYear } from '../src/shared/auTaxYears';
import { nzTaxYear } from '../src/shared/nzTaxYears';
import { usTaxYear } from '../src/shared/usTaxYears';
import { inGstr1Due, nzGstAnchor, taxReturnDue, tparDue, ukMtdItsaQuarters } from '../src/shared/dueDates';
import { t4aDue } from '../src/shared/caTaxYears';
import { incomeYearOf, incomeYearRange } from '../src/shared/incomeYear';
import { RETURN_FORMS, isReturnKind } from '../src/shared/taxReturns';

export type { Deadline };

type ProfitFn = (from: string, to: string) => { income: number; net: number };

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function spanLabel(from: string, to: string) {
  const m = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1];
  return from.slice(0, 7) === to.slice(0, 7) ? `${m(from)} ${from.slice(0, 4)}` : `${m(from)}–${m(to)} ${to.slice(0, 4)}`;
}

/**
 * Checks whether an unregistered business is near or over its country's
 * indirect-tax registration threshold (AU $75k, NZ $60k, GB £90k, CA $30k, IN ₹20L).
 * Returns null for countries without a threshold (US, OTHER).
 */
export function taxThreshold(p: { today: string }) {
  const s = getSettings();
  const profile = booksProfile();
  const cfg = profile.tax?.threshold;
  if (!cfg || !profile.tax) return null;
  const { db } = getBooks();
  const year = incomeYearOf(p.today, s.fiscalYearStart);
  // AU and NZ keep per-year threshold tables; other countries use the profile value.
  const threshold =
    s.country === 'AU' ? auTaxYear(year).rules.gstThreshold
    : s.country === 'NZ' ? nzTaxYear(year).rules.gstThreshold
    : cfg.amount;

  let from: string;
  let turnover: number;
  let projected: number;

  if (cfg.window === '4q') {
    // Canada: four consecutive calendar quarters (or a single quarter exceeding $30,000).
    const y = Number(p.today.slice(0, 4));
    const m = Number(p.today.slice(5, 7));
    const qStartMonth = Math.floor((m - 1) / 3) * 3; // 0, 3, 6, 9
    const start4q = new Date(Date.UTC(y, qStartMonth - 9, 1));
    from = start4q.toISOString().slice(0, 10);
    const qStart = new Date(Date.UTC(y, qStartMonth, 1)).toISOString().slice(0, 10);
    turnover = one<{ t: number }>(db,
      `SELECT COALESCE(SUM(l.gross - l.tax), 0) AS t FROM ledger_accrual l LEFT JOIN categories c ON c.id = l.category_id
       WHERE l.kind = 'income' AND l.date BETWEEN ? AND ? AND COALESCE(c.class, 'pnl') = 'pnl'`, from, p.today)!.t;
    const thisQuarter = one<{ t: number }>(db,
      `SELECT COALESCE(SUM(l.gross - l.tax), 0) AS t FROM ledger_accrual l LEFT JOIN categories c ON c.id = l.category_id
       WHERE l.kind = 'income' AND l.date BETWEEN ? AND ? AND COALESCE(c.class, 'pnl') = 'pnl'`, qStart, p.today)!.t;
    // Exceeding $30k in a single quarter also triggers immediate registration.
    projected = thisQuarter * 4;
  } else {
    const yearAgo = new Date(`${p.today}T00:00:00Z`);
    yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
    from = addDays(yearAgo.toISOString().slice(0, 10), 1);
    turnover = one<{ t: number }>(db,
      `SELECT COALESCE(SUM(l.gross - l.tax), 0) AS t FROM ledger_accrual l LEFT JOIN categories c ON c.id = l.category_id
       WHERE l.kind = 'income' AND l.date BETWEEN ? AND ? AND COALESCE(c.class, 'pnl') = 'pnl'`, from, p.today)!.t;
    const threeAgo = new Date(`${p.today}T00:00:00Z`);
    threeAgo.setUTCMonth(threeAgo.getUTCMonth() - 3);
    const recent = one<{ t: number }>(db,
      `SELECT COALESCE(SUM(l.gross - l.tax), 0) AS t FROM ledger_accrual l LEFT JOIN categories c ON c.id = l.category_id
       WHERE l.kind = 'income' AND l.date > ? AND l.date <= ? AND COALESCE(c.class, 'pnl') = 'pnl'`, threeAgo.toISOString().slice(0, 10), p.today)!.t;
    projected = recent * 4;
  }

  const share = threshold ? Math.max(turnover, projected) / threshold : 0;
  return {
    registered: s.taxEnabled,
    threshold,
    from,
    to: p.today,
    turnover,
    projected,
    share,
    level: share >= 1 ? 'over' : share >= 0.75 ? 'near' : 'under',
    taxName: profile.tax.name,
    window: cfg.window,
    note: cfg.note,
  } as const;
}

/**
 * Upcoming and overdue tax obligations across all supported countries:
 * - Indirect-tax returns (AU BAS, NZ GST, GB VAT, CA GST/HST, IN GST)
 * - AU PAYG instalments and TPAR
 * - NZ provisional tax
 * - US 1040-ES estimated tax and 1099-NEC
 */
export function allDeadlines(
  p: { today: string; days?: number },
  helpers: { profit: ProfitFn; scheduleCNet: (from: string, to: string) => number },
): Deadline[] {
  const s = getSettings();
  const profile = booksProfile();
  const out: Deadline[] = [];
  const within = (d: string) => {
    const days = daysBetween(p.today, d) - 1;
    return days <= (p.days ?? 30) && days >= -60;
  };
  const { db } = getBooks();

  // 1. Indirect-tax returns for any country with a return due-date rule.
  const reportKind = profile.tax?.report;
  if (s.taxEnabled && isReturnKind(reportKind) && taxReturnDue(s.country, p.today, p.today, { basLodgment: s.basLodgment, homeState: s.homeState })) {
    const form = RETURN_FORMS[reportKind];
    const lodged = new Set(
      all<{ k: string }>(db, "SELECT period_start || period_end AS k FROM tax_returns WHERE status = 'lodged'").map((r) => r.k),
    );
    const months = ({ monthly: 1, 'two-monthly': 2, quarterly: 3, 'six-monthly': 6, annual: 12 } as const)[s.taxPeriod];
    const periodAnchor =
      s.country === 'GB' ? s.vatQuarters
      : s.country === 'NZ' ? nzGstAnchor(s.fiscalYearStart, s.gstCycle, s.taxPeriod)
      : s.fiscalYearStart;
    const startYear = incomeYearOf(p.today, periodAnchor) - 1;
    const start = new Date(`${incomeYearRange(startYear, periodAnchor).from}T00:00:00Z`);
    for (let i = 0; i < 48; i += months) {
      const a = new Date(start);
      a.setUTCMonth(a.getUTCMonth() + i);
      const b = new Date(a);
      b.setUTCMonth(b.getUTCMonth() + months);
      b.setUTCDate(b.getUTCDate() - 1);
      const from = a.toISOString().slice(0, 10);
      const to = b.toISOString().slice(0, 10);
      if (to >= p.today) break;
      if (lodged.has(from + to)) continue;
      const due = taxReturnDue(s.country, from, to, { basLodgment: s.basLodgment, homeState: s.homeState });
      if (due && within(due)) {
        out.push({
          key: `return-${from}`,
          title: s.country === 'IN' ? `GSTR-3B for ${spanLabel(from, to)}` : `${form.short} for ${spanLabel(from, to)}`,
          due,
          route: '/reports/tax-return',
        });
      }
      if (s.country === 'IN') {
        const g1Due = inGstr1Due(from, to);
        if (within(g1Due)) {
          out.push({
            key: `gstr1-${from}`,
            title: `GSTR-1 for ${spanLabel(from, to)}`,
            due: g1Due,
            route: '/reports/tax-return',
          });
        }
      }
    }
  }

  // 2. Australia: PAYG instalments and TPAR.
  if (s.country === 'AU') {
    const year = incomeYearOf(p.today, s.fiscalYearStart);
    for (const y of [year - 1, year]) {
      const inputs = yearInputs(y);
      if (!inputs.paygAmount && !inputs.paygRatePct) continue;
      const r = paygInstalments({ year: y, today: p.today }, helpers.profit);
      for (const i of r.installments) {
        if (i.short > 0 && within(i.due)) {
          out.push({ key: `payg-${y}-${i.number}`, title: `PAYG instalment, quarter ${i.number}`, due: i.due, amount: i.short, route: '/reports/income-tax' });
        }
      }
    }
    const last = year - 1;
    const tparDate = tparDue(last);
    if (within(tparDate) && one(db, 'SELECT id FROM contacts WHERE is_1099 = 1')) {
      out.push({ key: `tpar-${last}`, title: 'Taxable payments annual report (TPAR)', due: tparDate, route: '/reports/tpar' });
    }
  }

  // 3. New Zealand: provisional tax instalments.
  if (s.country === 'NZ') {
    const year = incomeYearOf(p.today, s.fiscalYearStart);
    for (const y of [year - 1, year]) {
      const r = provisionalTax({ year: y, today: p.today }, helpers.profit);
      if (!r.provisional) continue;
      for (const i of r.installments) {
        if (i.short > 0 && within(i.due)) {
          out.push({ key: `prov-${y}-${i.number}`, title: `Provisional tax, instalment ${i.number}`, due: i.due, amount: i.short, route: '/reports/income-tax' });
        }
      }
    }
  }

  // 4. United States: 1040-ES estimated tax instalments and 1099-NEC.
  if (s.country === 'US') {
    const year = Number(p.today.slice(0, 4));
    for (const y of [year - 1, year]) {
      const r = estimatedTax({ year: y, today: p.today }, helpers.scheduleCNet);
      if (r.hasCategory && r.profit > 0) {
        for (const i of r.installments) {
          if (i.short > 0 && i.state !== 'paid' && within(i.due)) {
            out.push({ key: `es-${y}-${i.number}`, title: `Estimated tax payment ${i.number} (${y})`, due: i.due, amount: i.short, route: '/reports/estimated-tax' });
          }
        }
      }
    }
    const lastYear = year - 1;
    const necDue = usTaxYear(lastYear).rules.nec1099Due;
    if (within(necDue) && one(db, 'SELECT id FROM contacts WHERE is_1099 = 1')) {
      out.push({ key: `1099-${lastYear}`, title: `1099-NEC forms for ${lastYear}`, due: necDue, route: '/reports/1099-nec' });
    }
  }

  // 5. United Kingdom: Self Assessment return & Payments on Account (31 January and 31 July).
  if (s.country === 'GB') {
    const calYear = Number(p.today.slice(0, 4));
    for (const y of [calYear, calYear + 1]) {
      const jan31 = `${y}-01-31`;
      if (within(jan31)) {
        out.push({ key: `uk-sa-jan-${y}`, title: `Self Assessment return & 1st Payment on Account (${y - 2}-${String(y - 1).slice(-2)})`, due: jan31, route: '/reports/income-tax-return' });
      }
      const jul31 = `${y}-07-31`;
      if (within(jul31)) {
        out.push({ key: `uk-sa-jul-${y}`, title: `Self Assessment 2nd Payment on Account`, due: jul31, route: '/reports/income-tax-return' });
      }
      if (s.ukMtdItsa) {
        for (const q of ukMtdItsaQuarters(y)) {
          if (within(q.due)) {
            out.push({ key: `uk-mtd-itsa-${y}-q${q.quarter}`, title: `MTD for Income Tax ${q.label} update`, due: q.due, route: '/reports/income-tax-return' });
          }
        }
      }
    }
  }

  // 6. India: annual LUT renewal before 1 April, and Advance Tax instalments.
  if (s.country === 'IN') {
    const calYear = Number(p.today.slice(0, 4));
    if (s.lutNumber) {
      for (const y of [calYear, calYear + 1]) {
        const lutDue = `${y}-03-31`;
        if (within(lutDue)) {
          out.push({ key: `in-lut-${y}`, title: `Renew Letter of Undertaking (LUT) for FY ${y}-${String(y + 1).slice(-2)}`, due: lutDue, route: '/settings' });
        }
      }
    }
    for (const y of [calYear, calYear + 1]) {
      for (const [label, md] of [['Q1 (15%)', '06-15'], ['Q2 (45%)', '09-15'], ['Q3 (75%)', '12-15'], ['Q4 / 44ADA (100%)', '03-15']] as const) {
        const due = `${y}-${md}`;
        if (within(due)) {
          out.push({ key: `in-adv-${due}`, title: `Advance tax ${label}`, due, route: '/reports/india-tax' });
        }
      }
    }
  }

  // 7. Canada: T4A slips (last day of February), T1 payment (30 April), and T1 sole-proprietor filing (15 June).
  if (s.country === 'CA') {
    const calYear = Number(p.today.slice(0, 4));
    const lastYear = calYear - 1;
    const t4aDate = t4aDue(lastYear);
    if (within(t4aDate) && one(db, 'SELECT id FROM contacts WHERE is_1099 = 1')) {
      out.push({ key: `ca-t4a-${lastYear}`, title: `T4A slips for ${lastYear} (Box 048)`, due: t4aDate, route: '/reports/t4a' });
    }
    for (const y of [calYear, calYear + 1]) {
      const apr30 = `${y}-04-30`;
      if (within(apr30)) {
        out.push({ key: `ca-t1-pay-${y}`, title: `Income tax balance due (${y - 1})`, due: apr30, route: '/reports/income-tax-return' });
      }
      const jun15 = `${y}-06-15`;
      if (within(jun15)) {
        out.push({ key: `ca-t1-file-${y}`, title: `T1 / T2125 sole-proprietor return (${y - 1})`, due: jun15, route: '/reports/income-tax-return' });
      }
    }
  }

  // 8. Singapore: IRAS Form B income tax e-Filing (18 April).
  if (s.country === 'SG') {
    const calYear = Number(p.today.slice(0, 4));
    for (const y of [calYear, calYear + 1]) {
      const due = `${y}-04-18`;
      if (within(due)) {
        out.push({ key: `sg-formb-${y}`, title: `IRAS Form B income tax return (YA ${y})`, due, route: '/reports/year-end' });
      }
    }
  }

  // 9. Ireland: Revenue Form 11 Income Tax return & preliminary tax (31 October).
  if (s.country === 'IE') {
    const calYear = Number(p.today.slice(0, 4));
    for (const y of [calYear, calYear + 1]) {
      const due = `${y}-10-31`;
      if (within(due)) {
        out.push({ key: `ie-form11-${y}`, title: `Revenue Form 11 & preliminary tax (${y - 1})`, due, route: '/reports/year-end' });
      }
    }
  }

  // 10. South Africa: SARS IRP6 provisional tax (31 August and last day of February).
  if (s.country === 'ZA') {
    const calYear = Number(p.today.slice(0, 4));
    for (const y of [calYear, calYear + 1]) {
      const aug31 = `${y}-08-31`;
      if (within(aug31)) {
        out.push({ key: `za-irp6-1-${y}`, title: `SARS IRP6 provisional tax (1st period, ${y + 1} tax year)`, due: aug31, route: '/reports/year-end' });
      }
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      const febEnd = `${y}-02-${leap ? '29' : '28'}`;
      if (within(febEnd)) {
        out.push({ key: `za-irp6-2-${y}`, title: `SARS IRP6 provisional tax (2nd period, ${y} tax year)`, due: febEnd, route: '/reports/year-end' });
      }
    }
  }

  return out.sort((a, b) => a.due.localeCompare(b.due));
}
