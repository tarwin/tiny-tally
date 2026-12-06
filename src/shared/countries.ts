// Country profiles: what the books' country decides. Shared by the backend
// and the page, so no tjs:* imports and no Intl here.
//
// Each country lives in its own module under src/shared/profiles/. This file
// wires them together and exposes helpers used across backend and UI.
import { caRatePpm, caTaxWord } from './canada';
import { EXPORT_PLACE, gstHeads, gstRateText } from './india';
import { AU_PROFILE } from './profiles/au';
import { CA_PROFILE } from './profiles/ca';
import { GB_PROFILE } from './profiles/gb';
import { IE_PROFILE } from './profiles/ie';
import { IN_PROFILE } from './profiles/in';
import { NZ_PROFILE } from './profiles/nz';
import { OTHER_PROFILE, genericTax } from './profiles/other';
import { SG_PROFILE } from './profiles/sg';
import { US_PROFILE } from './profiles/us';
import { ZA_PROFILE } from './profiles/za';
import type { Country, CountryProfile, PaperSize } from './countryTypes';

export {
  DATE_FORMATS,
  PAPER,
  PAPER_SIZES,
  TAX_FREQUENCIES,
  abnError,
  einError,
  irdError,
  seedCategories,
  tidyAbn,
  tidyTin,
  tinError,
  type ContactTaxIdConfig,
  type Country,
  type CountryFeatures,
  type CountryProfile,
  type CountryTax,
  type DateFormat,
  type PaperSize,
  type RegistrationThreshold,
  type SeedCategory,
  type SubdivisionConfig,
  type TaxFrequency,
  type TaxReportKind,
} from './countryTypes';
export { genericTax } from './profiles/other';

export const COUNTRIES: Record<Country, CountryProfile> = {
  AU: AU_PROFILE,
  NZ: NZ_PROFILE,
  IN: IN_PROFILE,
  CA: CA_PROFILE,
  GB: GB_PROFILE,
  US: US_PROFILE,
  SG: SG_PROFILE,
  IE: IE_PROFILE,
  ZA: ZA_PROFILE,
  OTHER: OTHER_PROFILE,
};

const DEFAULT_LOCALES: Record<Country, string> = {
  AU: 'en-AU',
  NZ: 'en-NZ',
  US: 'en-US',
  GB: 'en-GB',
  CA: 'en-CA',
  IN: 'en-IN',
  SG: 'en-SG',
  IE: 'en-IE',
  ZA: 'en-ZA',
  OTHER: 'en-GB',
};

/** Default BCP-47 locale for a country's printed documents. */
export const localeFor = (country: string): string => {
  const p = countryProfile(country);
  return p.locale ?? DEFAULT_LOCALES[p.code] ?? 'en-GB';
};

/** The paper a country's books start on: Letter in the US and Canada, A4 elsewhere. */
export const paperFor = (country: string): PaperSize => countryProfile(country).paperSize;

/**
 * How far along each country's support is, shown when choosing one. Beta: in
 * use with real books. Alpha: built from the official guidance, not yet used
 * in earnest. Custom: generic profile where the user sets currency and tax.
 */
export type CountryStage = 'beta' | 'alpha' | 'custom';
export const COUNTRY_STAGE: Record<Country, CountryStage> = {
  AU: 'beta',
  CA: 'alpha',
  IE: 'alpha',
  IN: 'alpha',
  NZ: 'alpha',
  SG: 'alpha',
  GB: 'alpha',
  US: 'alpha',
  ZA: 'alpha',
  OTHER: 'custom',
};
export const STAGE_LABEL: Record<CountryStage, string> = { beta: 'Beta', alpha: 'Alpha', custom: 'Custom' };
/** What each stage means, for help text. */
export const STAGE_HELP: Record<CountryStage, string> = {
  beta: 'Beta: in use with real books, and still being polished.',
  alpha: 'Alpha: built from the official guidance but new, so check the figures with your accountant before relying on them.',
  custom: 'Custom: you set the currency, financial year and optional tax rate.',
};

const COUNTRY_ORDER: Country[] = ['AU', 'CA', 'IE', 'IN', 'NZ', 'SG', 'ZA', 'GB', 'US', 'OTHER'];

export const COUNTRY_OPTIONS = COUNTRY_ORDER.map((c) => ({
  label: COUNTRIES[c].name,
  value: c,
  description: COUNTRIES[c].summary,
  stage: COUNTRY_STAGE[c],
}));

/** Whether car trips and the asset register are in for this country: they follow its income tax rules. */
export const hasIncomeRules = (c: string | null | undefined) => {
  const f = countryProfile(c).features;
  return f.mileage || f.assets;
};

/**
 * Country profile overlaid with per-books customisation (for Generic / Other
 * books that choose their own tax name, currency, and claimable setting).
 */
export function effectiveProfile(books: { country: string; currency?: string; taxName?: string; taxClaimable?: boolean } | null | undefined): CountryProfile {
  const base = countryProfile(books?.country);
  if (base.code !== 'OTHER' || !books) return base;
  const tax = genericTax(books.taxName || 'Tax', books.taxClaimable !== false);
  return {
    ...base,
    currency: books.currency || base.currency,
    tax,
  };
}

/** What a new line starts at, where each line has a rate. Null everywhere else. */
export function defaultLineRate(books: { country: string; taxRatePpm: number; homeState?: string | null }, place: string | null | undefined, date: string) {
  const tax = countryProfile(books.country).tax;
  if (!tax?.lineRates) return null;
  if (tax.rateFollowsPlace) return caRatePpm(place && place !== EXPORT_PLACE ? place : books.homeState, date);
  return books.taxRatePpm;
}

/** A line's rate as printed beside it: 'GST 18%', 'HST 13%', 'VAT 5%'. */
export function lineRateText(country: string, ppm: number) {
  return `${country === 'CA' ? caTaxWord(ppm) : countryProfile(country).tax?.short ?? ''} ${gstRateText(ppm)}`;
}

/** The tax lines on a document's totals, one per rate (India: two where the state's share is half). */
export function taxHeadsFor(country: string, lines: { ratePpm: number; tax: number }[], split: 'intra' | 'inter') {
  if (country === 'IN') return gstHeads(lines, split);
  const byRate = new Map<number, number>();
  for (const l of lines) if (l.tax) byRate.set(l.ratePpm, (byRate.get(l.ratePpm) ?? 0) + l.tax);
  return [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([ppm, value]) => {
    const [word, rate] = lineRateText(country, ppm).split(' ');
    return { label: `${word} @ ${rate}`, value };
  });
}

export function isCountry(v: unknown): v is Country {
  return typeof v === 'string' && v in COUNTRIES;
}

export function countryProfile(c: string | null | undefined): CountryProfile {
  return isCountry(c) ? COUNTRIES[c] : COUNTRIES.AU;
}
