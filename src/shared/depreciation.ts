// Depreciation of business assets for the tax return, by country. Works one
// income year at a time from the year each asset was bought (or the year its
// figures were brought in from), so the value at the start of any year is
// what's left after the years before.
//
// Australia (ATO):
//   writeoff  the instant asset write-off: all of it in the year it's first used
//             (small businesses, under the year's limit; auTaxYears.ts)
//   pool      the small business pool: 15% in the year it goes in, 30% a year
//             after; once the pool's balance at year end (before that year's
//             depreciation) is under the write-off limit, all of it goes
//   dv        diminishing value: value × days held / days in year × 200% / effective life
//   pc        prime cost: cost × days held / days in year × 100% / effective life
// New Zealand (IRD):
//   writeoff  a low-value asset (under the year's limit; nzTaxYears.ts)
//   dv        diminishing value at IRD's rate, × months owned / 12
//   sl        straight line at IRD's rate, on cost, × months owned / 12
//   No depreciation in the year it's sold.
// United States (IRS Pub 946):
//   expense   section 179, bonus depreciation, or the $2,500 de minimis safe
//             harbor: all of it in the year it's placed in service
//   macrs5    5-year property (computers, cars, light trucks), 200% DB, half-year
//   macrs7    7-year property (office furniture, most equipment), 200% DB, half-year
//   sl        straight line over its life, half-year convention
//
// Selling or scrapping an asset: the difference between what you got and its
// value left is a balancing adjustment (AU), depreciation recovered or a loss
// (NZ), or a gain or loss on Form 4797 (US). A gain is capped at the
// depreciation claimed: anything over the cost is a capital gain.
//
// Business use under 100%: only that share is claimed. The value still goes
// down by the full amount.

import { incomeYearOf, incomeYearRange } from './incomeYear';
import { ukTaxYear } from './ukTaxYears';

export type Country = 'AU' | 'NZ' | 'US' | 'GB' | 'CA';
export type Method =
  | 'writeoff' | 'pool' | 'dv' | 'pc' | 'sl' | 'expense' | 'macrs5' | 'macrs7'
  | 'aia' | 'uk-main' | 'uk-special'
  | 'cca8' | 'cca10' | 'cca12' | 'cca50';

export const METHODS: Record<Country, { value: Method; label: string; help: string; needs?: 'life' | 'rate' }[]> = {
  AU: [
    { value: 'writeoff', label: 'Instant asset write-off', help: 'Small businesses: all of it this year, if it costs less than the limit.' },
    { value: 'pool', label: 'Small business pool', help: '15% the first year, then 30% a year.' },
    { value: 'dv', label: 'Diminishing value', help: '200% ÷ effective life, on the value left.', needs: 'life' },
    { value: 'pc', label: 'Prime cost', help: '100% ÷ effective life, on the cost.', needs: 'life' },
  ],
  NZ: [
    { value: 'writeoff', label: 'Low-value asset', help: 'All of it this year, if it costs less than the limit.' },
    { value: 'dv', label: 'Diminishing value', help: 'IRD’s rate for the asset, on the value left.', needs: 'rate' },
    { value: 'sl', label: 'Straight line', help: 'IRD’s rate for the asset, on the cost.', needs: 'rate' },
  ],
  US: [
    { value: 'expense', label: 'Section 179 / bonus / de minimis', help: 'All of it in the year it’s placed in service.' },
    { value: 'macrs5', label: 'MACRS 5-year', help: 'Computers, cars, light trucks.' },
    { value: 'macrs7', label: 'MACRS 7-year', help: 'Office furniture and most equipment.' },
    { value: 'sl', label: 'Straight line', help: 'Evenly over its life, half a year the first year.', needs: 'life' },
  ],
  GB: [
    { value: 'aia', label: 'Annual Investment Allowance (100%)', help: 'Claim 100% of qualifying plant and machinery in year one (up to £1,000,000).' },
    { value: 'uk-main', label: 'Main pool (WDA)', help: '18% writing-down allowance a year, 14% from 2026/27; full write-off when pool drops under £1,000.' },
    { value: 'uk-special', label: 'Special rate pool (6% WDA)', help: '6% writing-down allowance (higher-emission cars, integral features).' },
  ],
  CA: [
    { value: 'cca50', label: 'Class 50 — Computers (55%)', help: 'Computers and systems software: 55% declining balance (half-year rule in year one).' },
    { value: 'cca8', label: 'Class 8 — Furniture & equipment (20%)', help: 'Office furniture, tools and general equipment: 20% declining balance.' },
    { value: 'cca10', label: 'Class 10 — Vehicles (30%)', help: 'Motor vehicles: 30% declining balance.' },
    { value: 'cca12', label: 'Class 12 — Small tools & software (100%)', help: 'Tools under $500 and application software: 100% in year one (50% half-year rule for software).' },
  ],
};

/** Canada CRA CCA rates by class. */
const CCA_RATE: Record<'cca8' | 'cca10' | 'cca12' | 'cca50', number> = {
  cca8: 0.2,
  cca10: 0.3,
  cca12: 1.0,
  cca50: 0.55,
};

/** IRS Pub 946 Table A-1: 200% declining balance, half-year convention (percent of cost). */
const MACRS: Record<'macrs5' | 'macrs7', number[]> = {
  macrs5: [20, 32, 19.2, 11.52, 11.52, 5.76],
  macrs7: [14.29, 24.49, 17.49, 12.49, 8.93, 8.92, 8.93, 4.46],
};

export interface AssetIn {
  id: number;
  name: string;
  /** When bought (or first used / placed in service). */
  bought: string;
  /** Cents; before GST when registered. */
  cost: number;
  businessPct: number;
  method: Method;
  /** AU dv/pc and US sl: the effective life or recovery period. */
  lifeYears?: number | null;
  /** NZ dv/sl: IRD's rate, percent. */
  ratePct?: number | null;
  /** For an asset bought before these books: its value at the start of `openingYear`. */
  openingYear?: number | null;
  openingValue?: number | null;
  sold?: string | null;
  /** Cents; before GST when registered. */
  proceeds?: number | null;
  /** NZ: new business asset first used on or after 22 May 2025 (20% Investment Boost). */
  isNewAsset?: boolean;
}

/** NZ Investment Boost (Budget 2025): 20% upfront deduction for new assets first available from 22 May 2025. */
export const NZ_INVESTMENT_BOOST_FROM = '2025-05-22';

export interface AssetYear {
  id: number;
  name: string;
  method: Method;
  /** Value at the start of the year (or the cost, the year it's bought). */
  opening: number;
  depreciation: number;
  /** The business share of `depreciation`: what's claimed. */
  claimed: number;
  closing: number;
  /** Sold or scrapped this year. */
  disposal: null | {
    date: string;
    proceeds: number;
    /** Value left when it went. */
    value: number;
    /** proceeds − value: more than zero is income (capped at the depreciation claimed), less is a deduction. */
    adjustment: number;
    /** The business share of `adjustment`. */
    claimed: number;
  };
  /** Bought this year. */
  isNew: boolean;
}

export interface Limits {
  /** AU instant asset write-off, NZ low-value asset limit (cents, under). */
  writeOff: number;
}

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
/** Months from the month of `from` to the month of `to`, both counted. */
const months = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;

export function rateOf(country: Country, a: Pick<AssetIn, 'method' | 'lifeYears' | 'ratePct'>): number {
  if (country === 'NZ') return (a.ratePct ?? 0) / 100;
  if (a.method === 'dv') return a.lifeYears ? 2 / a.lifeYears : 0;
  if (a.method === 'pc' || a.method === 'sl') return a.lifeYears ? 1 / a.lifeYears : 0;
  return 0;
}

/** Each asset's figures for income year `year`, working through the years before it. */
export function depreciationYear(
  country: Country,
  assets: AssetIn[],
  year: number,
  yearStart: string,
  limits: (year: number) => Limits,
): AssetYear[] {
  const firstYear = (a: AssetIn) => a.openingYear ?? incomeYearOf(a.bought, yearStart);
  const start = Math.min(year, ...assets.map(firstYear));
  // Value left of each asset, and how many years it's been depreciated (for MACRS).
  const value = new Map<number, number>();
  let out: AssetYear[] = [];
  for (let y = start; y <= year; y++) {
    const { from, to } = incomeYearRange(y, yearStart);
    const inYear = days(from, to);
    out = [];
    for (const a of assets) {
      const first = firstYear(a);
      if (first > y) continue;
      const soldYear = a.sold ? incomeYearOf(a.sold, yearStart) : null;
      const isAuPool = country === 'AU' && a.method === 'pool';
      // AU pool assets that still carry a residual pool balance after disposal keep depreciating in the pool.
      if (soldYear != null && soldYear < y && !(isAuPool && (value.get(a.id) ?? 0) > 0)) continue;
      const isNew = first === y && a.openingYear == null;
      const opening = first === y ? (a.openingYear != null ? (a.openingValue ?? a.cost) : a.cost) : value.get(a.id) ?? 0;
      // Fully depreciated and still kept: nothing more to show until it's sold.
      if (first !== y && opening === 0 && soldYear !== y) continue;
      const held = isNew && a.bought > from ? a.bought : from;
      const until = soldYear === y ? a.sold! : to;
      const yearIndex = y - incomeYearOf(a.bought, yearStart);
      const rate = rateOf(country, a);
      // NZ 20% Investment Boost: 20% upfront in year 1, normal depreciation on remaining 80%.
      const nzBoost =
        country === 'NZ' && a.isNewAsset && a.method !== 'writeoff' && a.bought >= NZ_INVESTMENT_BOOST_FROM
          ? Math.round(a.cost * 0.2)
          : 0;
      const slBase = a.cost - nzBoost;
      let dep = 0;
      switch (a.method) {
        case 'writeoff':
        case 'expense':
        case 'aia':
          dep = isNew ? opening : 0;
          break;
        case 'pool':
          dep = opening * (isNew ? 0.15 : 0.3);
          break;
        case 'uk-main':
          dep = opening * (ukTaxYear(y).rules.mainPoolWdaPct / 100);
          break;
        case 'uk-special':
          dep = opening * 0.06;
          break;
        case 'cca8':
        case 'cca10':
        case 'cca12':
        case 'cca50': {
          const cca = CCA_RATE[a.method];
          // CRA half-year rule in year of acquisition (except 100% small tools under $500).
          const factor = isNew && a.method !== 'cca12' ? 0.5 : 1;
          dep = opening * cca * factor;
          break;
        }
        case 'dv':
          dep = country === 'NZ'
            ? (isNew && nzBoost ? nzBoost + (opening - nzBoost) * rate * (months(held, to) / 12) : opening * rate * (months(held, to) / 12))
            : opening * rate * (days(held, until) / inYear);
          break;
        case 'pc':
          dep = a.cost * rate * (days(held, until) / inYear);
          break;
        case 'sl':
          dep = country === 'NZ'
            ? (isNew && nzBoost ? nzBoost + slBase * rate * (months(held, to) / 12) : slBase * rate * (months(held, to) / 12))
            : a.cost * rate * (isNew || soldYear === y ? 0.5 : 1);
          break;
        case 'macrs5':
        case 'macrs7': {
          const pct = MACRS[a.method][yearIndex] ?? 0;
          dep = a.cost * (pct / 100) * (soldYear === y && yearIndex > 0 ? 0.5 : 1);
          break;
        }
      }
      // NZ & UK WDA & CA CCA: no normal depreciation in the year an asset is sold (balancing adjustment applies).
      if (soldYear === y && (country === 'NZ' || country === 'GB' || country === 'CA')) dep = 0;
      dep = Math.max(0, Math.min(opening, Math.round(dep)));
      const closing = opening - dep;
      const pct = Math.max(0, Math.min(100, a.businessPct)) / 100;
      let disposal: AssetYear['disposal'] = null;
      if (soldYear === y) {
        const proceeds = a.proceeds ?? 0;
        if (isAuPool) {
          // Reconciled against the pool balance below (ITAA 1997 Subdiv 328-D).
          disposal = { date: a.sold!, proceeds, value: closing, adjustment: 0, claimed: 0 };
        } else {
          // A gain stops at the cost: anything more is a capital gain.
          const adjustment = Math.min(proceeds, a.cost) - closing;
          disposal = { date: a.sold!, proceeds, value: closing, adjustment, claimed: Math.round(adjustment * pct) };
        }
      }
      out.push({ id: a.id, name: a.name, method: a.method, opening, depreciation: dep, claimed: Math.round(dep * pct), closing: disposal && !isAuPool ? 0 : closing, disposal, isNew });
      value.set(a.id, disposal && !isAuPool ? 0 : closing);
    }
    // AU small business pool (ITAA 1997 Subdiv 328-D):
    // Disposals reduce the pool balance by termination value rather than causing
    // standalone balancing adjustments. If the pool goes negative, the excess is
    // assessable income. If positive but under the write-off limit, the whole
    // remaining pool is written off.
    if (country === 'AU') {
      const pool = out.filter((r) => r.method === 'pool');
      if (pool.length) {
        const pctOf = (id: number) => {
          const a = assets.find((x) => x.id === id)!;
          return Math.max(0, Math.min(100, a.businessPct)) / 100;
        };
        const poolOpening = pool.reduce((t, r) => t + r.opening, 0);
        const soldRows = pool.filter((r) => r.disposal);
        const totalProceeds = soldRows.reduce((t, r) => t + r.disposal!.proceeds, 0);
        const adjustedPool = poolOpening - totalProceeds;

        if (adjustedPool <= 0) {
          // Pool went negative: no depreciation, closing = 0, excess is assessable income.
          const excess = -adjustedPool;
          for (const r of pool) {
            r.depreciation = 0;
            r.claimed = 0;
            r.closing = 0;
            value.set(r.id, 0);
          }
          if (excess > 0 && soldRows.length) {
            // Attribute assessable excess across sold rows (usually one).
            const last = soldRows[soldRows.length - 1];
            const pct = pctOf(last.id);
            last.disposal!.adjustment = excess;
            last.disposal!.claimed = Math.round(excess * pct);
          }
        } else if (adjustedPool < limits(y).writeOff) {
          // Remaining pool under instant write-off limit: write off the entire adjustedPool.
          let remainingToClaim = adjustedPool;
          for (const r of pool) {
            const pct = pctOf(r.id);
            const netAvail = Math.max(0, r.opening - (r.disposal?.proceeds ?? 0));
            const take = Math.min(remainingToClaim, netAvail);
            r.depreciation = take;
            r.claimed = Math.round(take * pct);
            r.closing = 0;
            value.set(r.id, 0);
            remainingToClaim -= take;
          }
          if (remainingToClaim > 0) {
            const target = pool.find((r) => !r.disposal) ?? pool[0];
            const pct = pctOf(target.id);
            target.depreciation += remainingToClaim;
            target.claimed = Math.round(target.depreciation * pct);
          }
        } else {
          // Normal pool year: 30% on existing + 15% on additions (capped at adjustedPool),
          // and termination value reduces closing pool balance.
          let totalDep = pool.reduce((t, r) => t + r.depreciation, 0);
          if (totalDep > adjustedPool) {
            let cut = totalDep - adjustedPool;
            for (const r of pool) {
              const take = Math.min(r.depreciation, cut);
              r.depreciation -= take;
              r.claimed = Math.round(r.depreciation * pctOf(r.id));
              cut -= take;
            }
            totalDep = adjustedPool;
          }
          // Reduce closing balances by disposal proceeds (starting with each disposed row, spilling any excess into other pool rows).
          let spill = 0;
          for (const r of pool) {
            const afterDep = r.opening - r.depreciation;
            const proc = r.disposal?.proceeds ?? 0;
            if (proc <= afterDep) {
              r.closing = afterDep - proc;
            } else {
              r.closing = 0;
              spill += proc - afterDep;
            }
            if (r.disposal) r.disposal.value = afterDep;
          }
          if (spill > 0) {
            for (const r of pool) {
              const take = Math.min(r.closing, spill);
              r.closing -= take;
              spill -= take;
            }
          }
          for (const r of pool) value.set(r.id, r.closing);
        }
      }
    }
    // UK small pools write-off: when remaining Main or Special pool balance is £1,000 or less, write off in full.
    if (country === 'GB') {
      for (const m of ['uk-main', 'uk-special'] as const) {
        const pool = out.filter((r) => r.method === m && !r.disposal);
        const left = pool.reduce((t, r) => t + r.opening, 0);
        if (left > 0 && left <= limits(y).writeOff) {
          for (const r of pool) {
            const a = assets.find((x) => x.id === r.id)!;
            const pct = Math.max(0, Math.min(100, a.businessPct)) / 100;
            r.depreciation = r.opening;
            r.claimed = Math.round(r.depreciation * pct);
            r.closing = 0;
            value.set(r.id, 0);
          }
        }
      }
    }
  }
  return out;
}
