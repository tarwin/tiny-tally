// United Kingdom Self Assessment figures by tax year (6 April to 5 April,
// keyed by the ending year: 2026 = 6 April 2025 to 5 April 2026).
// Sources: HMRC BIM75005 (simplified expenses), HMRC Capital Allowances,
// GOV.UK Income Tax rates and Class 4 NIC.

export interface UkTaxYear {
  year: number;
  /** HMRC AMAP mileage rates, tenths of a penny per mile (45p first 10,000 mi, 25p after). */
  mileageFirst: number;
  mileageAfter: number;
  mileageThreshold: number;
  /** Simplified working-from-home monthly flat rates (pence per month, by monthly hours). */
  wfhBands: { minHoursPerMonth: number; pencePerMonth: number }[];
  /** Annual Investment Allowance (pence): 100% upfront up to £1,000,000. */
  aiaLimit: number;
  /** Main pool writing-down allowance, % a year: 18%, then 14% from 6 April 2026. Special rate pool stays 6%. */
  mainPoolWdaPct: number;
  /** Small pools write-off threshold (pence): £1,000. */
  smallPoolLimit: number;
  /** VAT registration threshold (pence): £90,000 from 1 April 2024. */
  vatThreshold: number;
  /** Personal allowance and income tax brackets (England/Wales/NI, pence). */
  personalAllowance: number;
  /** Income over which the personal allowance goes down £1 for every £2 (pence): £100,000. */
  allowanceTaperFrom: number;
  /** On total income, with the full allowance; ukIncomeTaxEstimate applies the bands to taxable income. */
  brackets: { over: number; pct: number }[];
  /** Class 4 NIC: rate between lower and upper profits limits, and above upper. */
  class4Lower: number;
  class4Upper: number;
  class4MainPct: number;
  class4UpperPct: number;
  checked: string;
}

const COMMON: Omit<UkTaxYear, 'year'> = {
  mileageFirst: 450,
  mileageAfter: 250,
  mileageThreshold: 10_000,
  wfhBands: [
    { minHoursPerMonth: 101, pencePerMonth: 2_600 },
    { minHoursPerMonth: 51, pencePerMonth: 1_800 },
    { minHoursPerMonth: 25, pencePerMonth: 1_000 },
  ],
  aiaLimit: 100_000_000,
  mainPoolWdaPct: 18,
  smallPoolLimit: 100_000,
  vatThreshold: 9_000_000,
  personalAllowance: 1_257_000,
  allowanceTaperFrom: 10_000_000,
  brackets: [
    { over: 0, pct: 0 },
    { over: 1_257_000, pct: 20 },
    { over: 5_027_000, pct: 40 },
    { over: 12_514_000, pct: 45 },
  ],
  class4Lower: 1_257_000,
  class4Upper: 5_027_000,
  class4MainPct: 6,
  class4UpperPct: 2,
  checked: '2026-11-03',
};

export const UK_TAX_YEARS: Record<number, UkTaxYear> = {
  2025: { ...COMMON, year: 2025 },
  2026: { ...COMMON, year: 2026 },
  // Autumn Budget 2025: main rate cut to 14% from 6 April 2026 (income tax).
  // The new 40% first-year allowance (from 1 January 2026) isn't modelled.
  2027: { ...COMMON, year: 2027, mainPoolWdaPct: 14, checked: '2026-12-06' },
};

const YEARS = Object.keys(UK_TAX_YEARS).map(Number).sort((a, b) => a - b);

export function ukTaxYear(year: number): { rules: UkTaxYear; status: 'checked' | 'unchecked' | 'before' } {
  if (UK_TAX_YEARS[year]) return { rules: UK_TAX_YEARS[year], status: 'checked' };
  const before = year < YEARS[0];
  const near = UK_TAX_YEARS[before ? YEARS[0] : YEARS[YEARS.length - 1]];
  return { rules: { ...near, year }, status: before ? 'before' : 'unchecked' };
}

/**
 * Simplified HMRC working-from-home flat rate for `annualHours` worked at home
 * during the year (divides by 12 to pick the monthly band).
 */
export function ukSimplifiedWfh(annualHours: number, year: number): { deduction: number; monthlyPence: number } {
  if (!(annualHours > 0)) return { deduction: 0, monthlyPence: 0 };
  const avgMonth = annualHours / 12;
  const band = ukTaxYear(year).rules.wfhBands.find((b) => avgMonth >= b.minHoursPerMonth);
  if (!band) return { deduction: 0, monthlyPence: 0 };
  return { deduction: band.pencePerMonth * 12, monthlyPence: band.pencePerMonth };
}

/** Rough UK Income Tax + Class 4 NIC estimate (England/Wales/NI rates, no other income). */
export function ukIncomeTaxEstimate(profit: number, year: number) {
  const { rules } = ukTaxYear(year);
  const p = Math.max(0, profit);
  // The personal allowance goes down £1 for every £2 over £100,000, so it's gone at £125,140.
  const allowance = Math.max(0, rules.personalAllowance - Math.floor(Math.max(0, p - rules.allowanceTaperFrom) / 2));
  const taxable = Math.max(0, p - allowance);
  // The bands sit on taxable income: basic rate for the first £37,700, higher
  // rate to £125,140, additional rate after (where there's no allowance left).
  const [, basic, higher, additional] = rules.brackets;
  const basicBand = higher.over - basic.over;
  const additionalFrom = additional.over;
  const incomeTax =
    (Math.min(taxable, basicBand) * basic.pct) / 100 +
    (Math.max(0, Math.min(taxable, additionalFrom) - basicBand) * higher.pct) / 100 +
    (Math.max(0, taxable - additionalFrom) * additional.pct) / 100;
  const mainNic = p > rules.class4Lower
    ? ((Math.min(p, rules.class4Upper) - rules.class4Lower) * rules.class4MainPct) / 100
    : 0;
  const upperNic = p > rules.class4Upper
    ? ((p - rules.class4Upper) * rules.class4UpperPct) / 100
    : 0;
  return {
    incomeTax: Math.round(incomeTax),
    class4Nic: Math.round(mainNic + upperNic),
    total: Math.round(incomeTax + mainNic + upperNic),
  };
}
