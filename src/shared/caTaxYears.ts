// Canada sole proprietor tax year rules (calendar year, 1 Jan to 31 Dec).
// Sources: CRA Automobile allowance rates, CRA T4A guide (RC4157),
// CRA GST/HST Quick Method guide (RC4058).

export interface CaTaxYear {
  year: number;
  /** CRA prescribed per-km rate: tenths of a cent per km (first 5,000 km, then after). */
  kmFirst: number;
  kmAfter: number;
  kmThreshold: number;
  /** GST/HST small supplier threshold (cents): $30,000 over 4 consecutive quarters. */
  gstThreshold: number;
  /** T4A Box 048 reporting threshold (cents): $500 in a calendar year. */
  t4aThreshold: number;
  /** Quick Method 1% credit cap on tax-included eligible supplies (cents): $30,000. */
  quickCreditCap: number;
  checked: string;
}

const COMMON = {
  gstThreshold: 3_000_000,
  t4aThreshold: 50_000,
  quickCreditCap: 3_000_000,
  kmThreshold: 5_000,
  checked: '2026-11-03',
};

export const CA_TAX_YEARS: Record<number, CaTaxYear> = {
  2024: { ...COMMON, year: 2024, kmFirst: 700, kmAfter: 640 },
  2025: { ...COMMON, year: 2025, kmFirst: 720, kmAfter: 660 },
  2026: { ...COMMON, year: 2026, kmFirst: 730, kmAfter: 670, checked: '2026-12-06' },
};

const YEARS = Object.keys(CA_TAX_YEARS).map(Number).sort((a, b) => a - b);

export function caTaxYear(year: number): { rules: CaTaxYear; status: 'checked' | 'unchecked' | 'before' } {
  if (CA_TAX_YEARS[year]) return { rules: CA_TAX_YEARS[year], status: 'checked' };
  const before = year < YEARS[0];
  const near = CA_TAX_YEARS[before ? YEARS[0] : YEARS[YEARS.length - 1]];
  return { rules: { ...near, year }, status: before ? 'before' : 'unchecked' };
}

/**
 * Default CRA Quick Method remittance rate (ppm) for a service business by province.
 * (Retail/resale businesses use lower rates; the user can override in Settings.)
 */
export function caDefaultQuickRatePpm(province: string | null | undefined): number {
  switch (province) {
    case 'ON': return 88_000; // 8.8%
    case 'NB': case 'NL': case 'PE': return 100_000; // 10.0% (15% HST)
    case 'NS': return 94_000; // 9.4% (14% HST from 1 April 2025)
    default: return 36_000; // 3.6% in 5% GST provinces/territories
  }
}

/** Last day of February in `year + 1` (T4A filing deadline). */
export function t4aDue(year: number): string {
  const next = year + 1;
  const leap = (next % 4 === 0 && next % 100 !== 0) || next % 400 === 0;
  return `${next}-02-${leap ? '29' : '28'}`;
}
