// When things are due with the ATO and IRD: BAS and GST returns, PAYG
// instalments, NZ provisional tax, the TPAR. Dates that land on a weekend or
// a national public holiday move to the next working day (holidays.ts);
// state and provincial holidays aren't known.
import { nextWorkingDay, prevWorkingDay } from './holidays';

const pad = (n: number) => String(n).padStart(2, '0');

function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const au = (date: string) => nextWorkingDay(date, 'AU');
const nz = (date: string) => nextWorkingDay(date, 'NZ');
const ca = (date: string) => nextWorkingDay(date, 'CA');

/** The month after `periodEnd`'s, as [year, month 1–12]. */
function monthAfter(periodEnd: string): [number, number] {
  const y = Number(periodEnd.slice(0, 4));
  const m = Number(periodEnd.slice(5, 7));
  return m === 12 ? [y + 1, 1] : [y, m + 1];
}

/** Australia: how quarterly BAS is lodged (sets due-date concessions for Q1, Q3, Q4). */
export type BasLodgment = 'standard' | 'online' | 'agent';

function basMode(lodgment: boolean | BasLodgment): BasLodgment {
  if (lodgment === true) return 'online';
  if (lodgment === false) return 'standard';
  return lodgment;
}

/**
 * Australia: a quarterly BAS is due the 28th of the month after the quarter,
 * except October–December, due 28 February. Lodged online yourself, quarters
 * ending September, March and June get two more weeks (11 Nov, 12 May, 11 Aug).
 * Lodged through a registered tax or BAS agent, they get four more weeks
 * (25 Nov, 26 May, 25 Aug). Monthly is the 21st of the next month.
 * An annual GST return is due 31 October.
 */
export function basDue(periodStart: string, periodEnd: string, lodgment: boolean | BasLodgment = false): string {
  const mode = basMode(lodgment);
  const months = (Number(periodEnd.slice(0, 4)) - Number(periodStart.slice(0, 4))) * 12 + Number(periodEnd.slice(5, 7)) - Number(periodStart.slice(5, 7)) + 1;
  const [y, m] = monthAfter(periodEnd);
  if (months >= 12) return au(`${periodEnd.slice(0, 4)}-10-31`);
  if (months === 1) return au(`${y}-${pad(m)}-21`);
  if (periodEnd.slice(5) === '12-31') return au(`${y}-02-28`);
  const standard = `${y}-${pad(m)}-28`;
  const extra = months === 3 ? (mode === 'agent' ? 28 : mode === 'online' ? 14 : 0) : 0;
  return au(extra ? addDays(standard, extra) : standard);
}

/**
 * New Zealand: anchor 'MM-DD' for GST periods. Standard balance date '04-01'
 * produces odd-ending two-monthly periods (May, Jul, Sep, Nov, Jan, Mar).
 * Choosing 'even' shifts two-monthly periods to end in even months (Feb, Apr, Jun, Aug, Oct, Dec).
 */
export function nzGstAnchor(fiscalYearStart: string, gstCycle: 'odd' | 'even', taxPeriod: string): string {
  if (taxPeriod !== 'two-monthly') return fiscalYearStart;
  const m = Number(fiscalYearStart.slice(0, 2));
  const d = fiscalYearStart.slice(3, 5) || '01';
  // A two-monthly period starting in month `m` ends in month `m + 1`.
  const naturalOdd = (m + 1) % 2 === 1;
  const wantOdd = gstCycle === 'odd';
  if (naturalOdd === wantOdd) return fiscalYearStart;
  const shifted = m === 1 ? 12 : m - 1;
  return `${pad(shifted)}-${d}`;
}

/**
 * New Zealand: a GST return is due the 28th of the month after the period,
 * except a period ending in March (7 May) or November (15 January).
 */
export function nzGstDue(periodEnd: string): string {
  const [y, m] = monthAfter(periodEnd);
  const ending = Number(periodEnd.slice(5, 7));
  if (ending === 3) return nz(`${y}-05-07`);
  if (ending === 11) return nz(`${y + 1}-01-15`);
  return nz(`${y}-${pad(m)}-28`);
}

/**
 * Australia's quarterly PAYG instalments, for the income year ending 30 June
 * `year`: with the BAS for each quarter (28 October, 28 February, 28 April,
 * 28 July), two weeks later online, or four weeks later via a tax/BAS agent.
 */
export function paygDue(year: number, lodgment: boolean | BasLodgment = false): string[] {
  const mode = basMode(lodgment);
  const extra = mode === 'agent' ? 28 : mode === 'online' ? 14 : 0;
  return [addDays(`${year - 1}-10-28`, extra), `${year}-02-28`, addDays(`${year}-04-28`, extra), addDays(`${year}-07-28`, extra)].map(au);
}

/**
 * New Zealand provisional tax, standard method, for the income year ending
 * 31 March `year`:
 * - Standard (3 instalments): 28 August, 15 January, 7 May.
 * - 6-monthly GST filers (2 instalments): 28 October, 7 May.
 */
export function provisionalDue(year: number, sixMonthly = false): string[] {
  return (sixMonthly
    ? [`${year - 1}-10-28`, `${year}-05-07`]
    : [`${year - 1}-08-28`, `${year}-01-15`, `${year}-05-07`]).map(nz);
}

/** NZ terminal tax: 7 February after the year (7 April with a tax agent). */
export function terminalTaxDue(year: number, agent = false): string {
  return nz(agent ? `${year + 1}-04-07` : `${year + 1}-02-07`);
}

/** Australia's TPAR, for the income year ending 30 June `year`: 28 August. */
export function tparDue(year: number): string {
  return au(`${year}-08-28`);
}

/** Last day of month `m` (1–12) in year `y`, as YYYY-MM-DD. */
function endOfMonth(y: number, m: number): string {
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

function periodMonths(periodStart: string, periodEnd: string) {
  return (Number(periodEnd.slice(0, 4)) - Number(periodStart.slice(0, 4))) * 12 + Number(periodEnd.slice(5, 7)) - Number(periodStart.slice(5, 7)) + 1;
}

/**
 * United Kingdom: VAT return deadline is 1 calendar month plus 7 days after period end.
 * Cleared electronic payment must reach HMRC by the last working day on or before that date.
 */
export function ukVatDue(periodEnd: string): string {
  const y = Number(periodEnd.slice(0, 4));
  const m = Number(periodEnd.slice(5, 7)) + 2;
  const ny = y + Math.floor((m - 1) / 12);
  const nm = ((m - 1) % 12) + 1;
  return `${ny}-${pad(nm)}-07`;
}

/** Last UK working day on or before the VAT deadline (for cleared bank payment to HMRC). */
export function ukVatPaymentDue(periodEnd: string): string {
  return prevWorkingDay(ukVatDue(periodEnd), 'GB');
}

/**
 * UK Making Tax Digital for Income Tax (MTD ITSA) standard quarterly update deadlines
 * for the tax year ending 5 April `year` (from April 2026 for £50k+, April 2027 for £30k+).
 */
export function ukMtdItsaQuarters(year: number): { quarter: number; label: string; from: string; to: string; due: string }[] {
  const s = year - 1;
  return [
    { quarter: 1, label: 'Q1 (6 Apr–5 Jul)', from: `${s}-04-06`, to: `${s}-07-05`, due: `${s}-08-07` },
    { quarter: 2, label: 'Q2 (6 Jul–5 Oct)', from: `${s}-07-06`, to: `${s}-10-05`, due: `${s}-11-07` },
    { quarter: 3, label: 'Q3 (6 Oct–5 Jan)', from: `${s}-10-06`, to: `${year}-01-05`, due: `${year}-02-07` },
    { quarter: 4, label: 'Q4 (6 Jan–5 Apr)', from: `${year}-01-06`, to: `${year}-04-05`, due: `${year}-05-07` },
  ];
}

/**
 * Canada: monthly and quarterly GST/HST returns are due 1 month after period end
 * (shifted to the next business day if on a weekend or CRA statutory holiday).
 * Annual sole proprietors with a 31 December year-end file by 15 June (payment
 * is due 30 April); other year-ends are due 3 months after period end.
 */
export function caGstDue(periodStart: string, periodEnd: string): string {
  const months = periodMonths(periodStart, periodEnd);
  if (months >= 12) {
    if (periodEnd.slice(5) === '12-31') return ca(`${Number(periodEnd.slice(0, 4)) + 1}-06-15`);
    const y = Number(periodEnd.slice(0, 4));
    const m = Number(periodEnd.slice(5, 7)) + 3;
    const ny = y + Math.floor((m - 1) / 12);
    const nm = ((m - 1) % 12) + 1;
    return ca(endOfMonth(ny, nm));
  }
  const [y, m] = monthAfter(periodEnd);
  return ca(endOfMonth(y, m));
}

// India: GST due dates don't move for Sundays or holidays. The CBIC extends
// them by notification when it chooses to (GSTR-3B for September 2025 moved
// from 20 to 25 October that way), so they're shown as the law sets them.

/**
 * India: GSTR-1 is due the 11th of the next month for monthly filers, or
 * the 13th of the month after the quarter for QRMP quarterly filers.
 */
export function inGstr1Due(periodStart: string, periodEnd: string): string {
  const months = periodMonths(periodStart, periodEnd);
  const [y, m] = monthAfter(periodEnd);
  return `${y}-${pad(m)}-${months === 1 ? '11' : '13'}`;
}

/**
 * QRMP GSTR-3B is due the 22nd in these states and union territories (by GST
 * state code: the west and south), and the 24th everywhere else (CGST Rule 61).
 */
const IN_QRMP_22ND = new Set(['22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37']);

/**
 * India: GSTR-3B is due the 20th of the next month for monthly filers. For
 * quarterly QRMP filers it's the 22nd or 24th, by state; with no state known,
 * the earlier date.
 */
export function inGstDue(periodStart: string, periodEnd: string, homeState?: string | null): string {
  const months = periodMonths(periodStart, periodEnd);
  const [y, m] = monthAfter(periodEnd);
  const quarterly = homeState && !IN_QRMP_22ND.has(homeState) ? '24' : '22';
  return `${y}-${pad(m)}-${months === 1 ? '20' : quarterly}`;
}

/** Singapore: IRAS GST F5 is due 1 month after the end of the accounting period (last day of following month). */
export function sgGstDue(periodEnd: string): string {
  const [y, m] = monthAfter(periodEnd);
  return endOfMonth(y, m);
}

/**
 * Ireland: Revenue VAT3 is due on the 23rd of the following month for ROS
 * online filers (19th on paper). Not moved for weekends or bank holidays:
 * Revenue's guidance gives the 23rd as fixed, and we found nothing saying it moves.
 */
export function ieVatDue(periodEnd: string): string {
  const [y, m] = monthAfter(periodEnd);
  return `${y}-${pad(m)}-23`;
}

/** South Africa: SARS VAT201 via eFiling is due on the last business day of the following month. */
export function zaVatDue(periodEnd: string): string {
  const [y, m] = monthAfter(periodEnd);
  return prevWorkingDay(endOfMonth(y, m), 'ZA');
}

/** Unified indirect-tax return due date for any supported country, or null when unknown. */
export function taxReturnDue(
  country: string,
  periodStart: string,
  periodEnd: string,
  opts: { basOnline?: boolean; basLodgment?: BasLodgment; homeState?: string | null } = {},
): string | null {
  switch (country) {
    case 'AU': return basDue(periodStart, periodEnd, opts.basLodgment ?? !!opts.basOnline);
    case 'NZ': return nzGstDue(periodEnd);
    case 'GB': return ukVatDue(periodEnd);
    case 'CA': return caGstDue(periodStart, periodEnd);
    case 'IN': return inGstDue(periodStart, periodEnd, opts.homeState);
    case 'SG': return sgGstDue(periodEnd);
    case 'IE': return ieVatDue(periodEnd);
    case 'ZA': return zaVatDue(periodEnd);
    default: return null;
  }
}
