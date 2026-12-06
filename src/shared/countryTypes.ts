// Shared types and helpers for per-country profiles (src/shared/profiles/*).
// No tjs:* imports and no Intl here: this file ships in both backend and page.
import { INDIRECT_TAX_KEY, type TaxCode, type TaxCodeInfo } from './tax';

/** How the books show dates: '10 May 2026', 'May 10, 2026' or '2026-05-10'. */
export type DateFormat = 'dmy' | 'mdy' | 'ymd';
export const DATE_FORMATS: DateFormat[] = ['dmy', 'mdy', 'ymd'];

/** What printouts and PDFs are laid out on. */
export type PaperSize = 'a4' | 'letter';
export const PAPER_SIZES: PaperSize[] = ['a4', 'letter'];
/** Width and height in mm, and the name CSS @page knows it by. */
export const PAPER: Record<PaperSize, { label: string; width: number; height: number; css: string }> = {
  a4: { label: 'A4 (210 × 297 mm)', width: 210, height: 297, css: 'A4' },
  letter: { label: 'US Letter (8.5 × 11 in)', width: 215.9, height: 279.4, css: 'letter' },
};

export type Country = 'AU' | 'NZ' | 'US' | 'IN' | 'CA' | 'GB' | 'SG' | 'IE' | 'ZA' | 'OTHER';

/** How often tax returns are filed. */
export type TaxFrequency = 'monthly' | 'two-monthly' | 'quarterly' | 'six-monthly' | 'annual';
export const TAX_FREQUENCIES: TaxFrequency[] = ['monthly', 'two-monthly', 'quarterly', 'six-monthly', 'annual'];

export interface CountryFeatures {
  incomeReturn: 'au-p8' | 'nz-ir10' | 'schedule-c' | 'uk-sa103' | 'ca-t2125' | null;
  mileage: boolean;
  assets: boolean;
  /** 'client' (NZ/IN withholding on invoices), 'supplier-no-abn' (AU 47% on bills), or null. */
  withholding: 'client' | 'supplier-no-abn' | null;
  contractorReport: 'tpar' | '1099-nec' | 't4a' | null;
  estimatedTax: 'payg' | 'provisional' | '1040-es' | null;
}

export interface SubdivisionConfig {
  label: string;
  blankLabel: string;
  options: { code: string; name: string }[];
  check(code: string): boolean;
  homeHelp(code: string): string;
}

export interface ContactTaxIdConfig {
  label: string;
  placeholder: string;
  help?: string;
  customers: boolean;
  vendors: boolean;
  /** Print the customer's tax ID on invoices when present. */
  showOnInvoice?: boolean;
  /** Domestic only (skip when the contact is abroad). */
  domesticOnly?: boolean;
  check(v: string | null | undefined): string | null;
  format?(v: string | null): string | null;
}

export interface RegistrationThreshold {
  /** Threshold amount in minor units (cents/pence/paise). */
  amount: number;
  /** Rolling 12 months, or 4 consecutive calendar quarters (Canada). */
  window: '12m' | '4q';
  /** Statutory days to register once over (if applicable). */
  noticeDays?: number;
  /** Short authority guidance shown on the dashboard banner. */
  note: string;
}

export type TaxReportKind = 'bas' | 'nz-gst' | 'us-sales-tax' | 'in-gst' | 'ca-gst' | 'uk-vat' | 'sg-gst' | 'ie-vat' | 'za-vat' | 'generic-tax';

export interface CountryTax {
  /** What the tax is called: 'GST', 'VAT', 'Sales tax'. */
  name: string;
  /** In running text: "inc. GST", "plus tax". */
  short: string;
  /** Tax office name in running copy: 'the ATO', 'IRD', 'HMRC'. */
  authority: string;
  /** Shown on the Balance Sheet explaining the tax liability account. */
  balanceSheetNote: string;
  /** Tile metadata for the Reports hub. */
  reportTile: { to: string; title: string; body: string };
  /** The switch that turns it on. */
  registered: { label: string; help: string };
  defaultRatePpm: number;
  /** Whether the rate is the person's to set (US, IN, OTHER) or fixed by law (AU, NZ, CA, GB). */
  rateEditable: boolean;
  /** Whether the user can choose the tax name (OTHER). */
  nameEditable?: boolean;
  /** Whether the user can choose if purchase tax is claimable (OTHER). */
  claimableEditable?: boolean;
  /** The default for new invoices. */
  pricesIncludeTax: boolean;
  /** Documents spell out "ex. GST" and "inc. GST" (AU, NZ), or just say Subtotal and Total. */
  spellOut: boolean;
  /** A credit note is called an adjustment note (AU, for the ATO). */
  adjustmentNote: boolean;
  /** Every code this country uses. */
  codes: TaxCode[];
  /** The code for a new line on each side. */
  defaultCode: { sales: TaxCode; purchases: TaxCode };
  /** What a code is called here, where it isn't what the other countries call it. */
  codeLabels?: Partial<Record<TaxCode, Pick<TaxCodeInfo, 'label' | 'help'>>>;
  /** Each line has its own rate, from this list, instead of the document having one. */
  lineRates?: { ppm: number; label: string }[];
  /** The rate comes from where the sale is made, not from what's being sold (Canada). */
  rateFollowsPlace?: boolean;
  /** Tax falls due when the invoice is issued, so there's no cash basis to choose (India, Canada). */
  accrualOnly?: boolean;
  /** The accounting basis new books start on. */
  defaultBasis: 'cash' | 'accrual';
  /** The ledger account the tax sits in. */
  account: string;
  /** The tax report the books prepare. */
  report: TaxReportKind;
  /** Optional registration threshold check when tax is turned off. */
  threshold?: RegistrationThreshold;
  /** The filing frequencies on offer, and the usual one. */
  frequencies: { value: TaxFrequency; label: string; description?: string }[];
  defaultFrequency: TaxFrequency;
}

export interface CountryProfile {
  code: Country;
  name: string;
  /** What these books get, shown when choosing a country. */
  summary: string;
  currency: string;
  /** Default BCP-47 locale for printed documents (e.g. 'en-AU', 'en-IE'). */
  locale?: string;
  /** Whether the user picks their currency at setup (OTHER). */
  currencyEditable?: boolean;
  /** 'MM-DD' */
  fiscalYearStart: string;
  /** How dates show until the books choose otherwise, and how to read 03/10/2026 on import. */
  dateOrder: 'dmy' | 'mdy';
  paperSize: PaperSize;
  distanceUnit: 'mi' | 'km';
  features: CountryFeatures;
  subdivisions?: SubdivisionConfig;
  taxId: {
    label: string;
    placeholder: string;
    /** null when it looks fine (or is empty). */
    check(v: string): string | null;
  };
  contactTaxId?: ContactTaxIdConfig;
  /** null: no tax support for this country yet. */
  tax: CountryTax | null;
  /** The document title when it's left as the default. */
  invoiceTitle(taxRegistered: boolean): string;
  categories: { income: SeedCategory[]; expense: SeedCategory[] };
}

export interface SeedCategory {
  name: string;
  taxCode: TaxCode | null;
  /** Default 'pnl'. The rest are money kept off Profit & Loss. */
  class?: 'tax' | 'owner' | 'loan' | 'asset';
  /** The tax form line or role marker it maps onto. */
  reportLine?: string;
  /** Share of input tax claimable on purchases (0-100, default 100). */
  itcPct?: number;
}

// ---- shared validators ---------------------------------------------------------

/** ABNs are 11 digits with a weighted checksum; catch typos early. */
export function abnError(abn: string | null | undefined) {
  const digits = (abn ?? '').replace(/\s/g, '');
  if (!digits) return null;
  if (!/^\d{11}$/.test(digits)) return 'An ABN is 11 digits.';
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = [...digits].reduce((t, d, i) => t + (Number(d) - (i === 0 ? 1 : 0)) * w[i], 0);
  return sum % 89 === 0 ? null : "That ABN doesn't check out. Check for a typo.";
}

/** 12 345 678 901, the way the ABR shows it. */
export function tidyAbn(abn: string | null) {
  const d = abn?.replace(/\s/g, '') ?? '';
  return /^\d{11}$/.test(d) ? `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}` : abn;
}

/** IRD numbers (used as the GST number) are 8 or 9 digits with a check digit. */
export function irdError(ird: string | null | undefined) {
  const digits = (ird ?? '').replace(/[\s-]/g, '');
  if (!digits) return null;
  if (!/^\d{8,9}$/.test(digits)) return 'A GST number is 8 or 9 digits.';
  const n = digits.padStart(9, '0');
  if (Number(n) < 10_000_000 || Number(n) > 150_000_000) return "That GST number doesn't look right. Check for a typo.";
  const check = (weights: number[]) => {
    const r = weights.reduce((t, w, i) => t + Number(n[i]) * w, 0) % 11;
    return r === 0 ? 0 : 11 - r;
  };
  let c = check([3, 2, 7, 6, 5, 4, 3, 2]);
  if (c === 10) c = check([7, 4, 3, 2, 5, 2, 7, 6]);
  return c !== 10 && c === Number(n[8]) ? null : "That GST number doesn't look right. Check for a typo.";
}

export function einError(ein: string | null | undefined) {
  const v = (ein ?? '').trim();
  if (!v) return null;
  return /^\d{2}-?\d{7}$/.test(v) ? null : 'An EIN is 9 digits, like 12-3456789.';
}

/** An SSN (123-45-6789) or EIN (12-3456789): 9 digits either way. */
export function tinError(tin: string | null | undefined) {
  const v = (tin ?? '').trim();
  if (!v) return null;
  return /^\d{9}$/.test(v.replace(/[\s-]/g, '')) ? null : 'A TIN (SSN or EIN) is 9 digits.';
}

/** Kept as typed, but tidied to the usual dashes when it's plainly an SSN or EIN. */
export function tidyTin(tin: string | null) {
  if (!tin) return null;
  const d = tin.replace(/[\s-]/g, '');
  if (!/^\d{9}$/.test(d)) return tin;
  return /^\d{3}-\d{2}-\d{4}$/.test(tin.trim()) ? tin.trim() : /^\d{2}-\d{7}$/.test(tin.trim()) ? tin.trim() : d;
}

// ---- shared seed categories ----------------------------------------------------

export interface SeedOptions {
  /** Per-category tax codes; the rest get the side's default. */
  codes?: Partial<Record<string, TaxCode>>;
  /** The default code per side; null when the country has no tax support yet. */
  fallback: { income: TaxCode; expense: TaxCode } | null;
  /** The categories tax payments and refunds go to. */
  taxPayment?: string;
  taxRefund?: string;
  /** Extra expense categories this country starts with. */
  extraExpenses?: string[];
  /** Shared expense categories this country leaves out. */
  withoutExpenses?: string[];
  /** Extra expense categories kept off Profit & Loss. */
  offExpenses?: { name: string; class: 'owner' | 'asset' }[];
  /** Tax form line key per category name. */
  lines?: Record<string, string>;
  /** Claimable input tax percentage per expense category name (default 100). */
  itcPcts?: Record<string, number>;
}

/** The starting categories. The tax code is only used where tax is on. */
export function seedCategories(o: SeedOptions) {
  const make = (names: string[], kind: 'income' | 'expense') =>
    names.map((name): SeedCategory => ({
      name,
      taxCode: o.codes?.[name] ?? o.fallback?.[kind] ?? null,
      ...(o.lines?.[name] ? { reportLine: o.lines[name] } : {}),
      ...(kind === 'expense' && o.itcPcts?.[name] !== undefined ? { itcPct: o.itcPcts[name] } : {}),
    }));
  // Off Profit & Loss, and never on a tax return.
  const off = (name: string, cls: NonNullable<SeedCategory['class']>, reportLine?: string): SeedCategory => ({
    name,
    taxCode: o.fallback && 'NTR',
    class: cls,
    ...(reportLine || o.lines?.[name] ? { reportLine: reportLine ?? o.lines?.[name] } : {}),
  });
  return {
    income: [
      ...make(['Sales', 'Services', 'Interest Income', 'Other Income'], 'income'),
      ...(o.taxRefund ? [off(o.taxRefund, 'tax', INDIRECT_TAX_KEY)] : []),
      off('Owner Contribution', 'owner'),
      off('Loan Received', 'loan'),
    ],
    expense: [
      ...make([
        'Advertising & Marketing',
        'Bank Fees',
        'Contractors',
        'Equipment',
        'Insurance',
        'Meals & Entertainment',
        'Office Supplies',
        'Professional Fees',
        'Rent',
        'Software & Subscriptions',
        'Taxes & Licences',
        'Travel',
        'Utilities',
        ...(o.extraExpenses ?? []),
        'Uncategorised Expense',
      ].filter((n) => !o.withoutExpenses?.includes(n)), 'expense'),
      ...(o.taxPayment ? [off(o.taxPayment, 'tax', INDIRECT_TAX_KEY)] : []),
      off('Income Tax Payment', 'tax'),
      off('Owner Drawings', 'owner'),
      ...(o.offExpenses ?? []).map((c) => off(c.name, c.class)),
      off('Loan Repayment', 'loan'),
    ],
  };
}
