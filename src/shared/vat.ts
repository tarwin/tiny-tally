// Cross-border B2B VAT helpers (5.2): EU member states, VAT ID format checks,
// and supply classification (domestic / eu-b2b / eu-b2c / non-eu).

export const EU_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR', 'GR',
  'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

export type CrossBorderClass = 'domestic' | 'eu-b2b' | 'eu-b2c' | 'non-eu';

/**
 * Classifies a contact relative to the books' country for VAT / reverse-charge rules.
 * When `booksCountry` is an EU member state, foreign EU contacts with a VAT ID
 * are classified as `'eu-b2b'` (intra-community reverse charge).
 */
export function classifySupply(
  booksCountry: string,
  contactCountry: string | null | undefined,
  contactVatId: string | null | undefined,
): CrossBorderClass {
  const c = (contactCountry ?? '').trim().toUpperCase();
  if (!c || c === booksCountry) return 'domestic';
  if (EU_COUNTRIES.has(booksCountry) && EU_COUNTRIES.has(c)) {
    return (contactVatId ?? '').trim() ? 'eu-b2b' : 'eu-b2c';
  }
  return 'non-eu';
}

/** Per-country VAT ID regex patterns for common European / UK jurisdictions. */
const VAT_PATTERNS: Record<string, RegExp> = {
  IE: /^(IE)?(\d{7}[A-W]{1,2}|\d[A-Z+*]\d{5}[A-W])$/,
  GB: /^(GB)?(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/,
  DE: /^(DE)?\d{9}$/,
  FR: /^(FR)?[A-Z0-9]{2}\d{9}$/,
  NL: /^(NL)?\d{9}B\d{2}$/,
  ES: /^(ES)?[A-Z0-9]\d{7}[A-Z0-9]$/,
  IT: /^(IT)?\d{11}$/,
  BE: /^(BE)?0?\d{9}$/,
  AT: /^(AT)?U\d{8}$/,
  SE: /^(SE)?\d{12}$/,
  DK: /^(DK)?\d{8}$/,
  FI: /^(FI)?\d{8}$/,
  PT: /^(PT)?\d{9}$/,
  PL: /^(PL)?\d{10}$/,
};

/** Validates a VAT number for `country` (or any EU/UK prefix when country is omitted). Returns null if valid or empty. */
export function euVatError(raw: string | null | undefined, country?: string): string | null {
  const v = (raw ?? '').replace(/[\s.-]/g, '').toUpperCase();
  if (!v) return null;
  const code = (country ?? v.slice(0, 2)).toUpperCase();
  const re = VAT_PATTERNS[code];
  if (re) return re.test(v) ? null : `That ${code} VAT number doesn't look right. Check for a typo.`;
  return /^[A-Z]{2}[A-Z0-9]{4,14}$/.test(v) ? null : 'A VAT ID starts with a 2-letter country code followed by 4 to 14 letters or digits.';
}

/** Mandatory legal wording printed on B2B reverse-charge invoices. */
export const REVERSE_CHARGE_NOTICE = 'Reverse charge: customer to account for VAT.';
