import type { Database } from 'tjs:sqlite';
import { COUNTRIES, effectiveProfile, seedCategories, type Country, type SeedCategory } from '../src/shared/countries';
import { isCurrency } from '../src/shared/currency';

export interface BooksSetup {
  /** The owner's legal name. */
  name: string;
  /** The first trading name; defaults to `name`. */
  tradingName?: string;
  country: Country;
  /** Generic / Other books: ISO 4217 currency code (e.g. 'EUR', 'SGD', 'JPY'). */
  currency?: string;
  /** 'MM-DD', the day the financial year starts. */
  fiscalYearStart: string;
  /** Registered for the country's tax (only where it's supported). */
  taxEnabled?: boolean;
  /** Where the person sets the rate (US, IN, OTHER); parts per million. */
  taxRatePpm?: number;
  /** Generic / Other books: custom name for the tax ('VAT', 'GST', 'Sales tax'). */
  taxName?: string;
  /** Generic / Other books: whether tax on purchases is claimable. */
  taxClaimable?: boolean;
}

export function seedBooks(db: Database, setup: BooksSetup) {
  const base = COUNTRIES[setup.country];
  const currency = base.currencyEditable && isCurrency(setup.currency?.toUpperCase())
    ? setup.currency!.toUpperCase()
    : base.currency;
  const taxName = setup.taxName?.trim() || 'Tax';
  const taxClaimable = setup.taxClaimable !== false;
  const profile = effectiveProfile({ country: base.code, currency, taxName, taxClaimable });
  const meta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  meta.run('books_name', setup.name);
  meta.run('country', profile.code);
  meta.run('currency', profile.currency);
  meta.run('fiscal_year_start', setup.fiscalYearStart);
  meta.run('created_at', new Date().toISOString());
  meta.run('tax_enabled', profile.tax && (setup.taxEnabled ?? true) ? '1' : '0');
  if (profile.tax) meta.run('tax_rate_ppm', String(profile.tax.rateEditable ? (setup.taxRatePpm ?? profile.tax.defaultRatePpm) : profile.tax.defaultRatePpm));
  if (profile.code === 'OTHER') {
    meta.run('tax_name', taxName);
    meta.run('tax_claimable', taxClaimable ? '1' : '0');
  }
  meta.run('tax_basis', profile.tax?.defaultBasis ?? 'cash');
  meta.run('tax_period', profile.tax?.defaultFrequency ?? 'quarterly');
  meta.run('prices_include_tax', profile.tax && !profile.tax.pricesIncludeTax ? '0' : '1');
  meta.run('invoice_prefix', 'INV-');
  meta.run('invoice_next', '1');
  meta.run('payment_terms_days', '14');
  meta.finalize();

  // For OTHER books, seed categories using the chosen tax name and claimable mode.
  const seeded = profile.code === 'OTHER'
    ? seedCategories({
        codes: taxClaimable ? { 'Interest Income': 'EXE', 'Bank Fees': 'EXE' } : { 'Interest Income': 'NON', 'Other Income': 'NON' },
        fallback: taxClaimable ? { income: 'GST', expense: 'GST' } : { income: 'TAX', expense: 'NTR' },
        taxPayment: `${taxName} Payment`,
        taxRefund: taxClaimable ? `${taxName} Refund` : undefined,
      })
    : profile.categories;

  // The v3 migration already ran on this fresh file and found no categories,
  // so set codes here.
  const cat = db.prepare('INSERT INTO categories (name, kind, class, sort, tax_code, report_line, itc_pct) VALUES (?, ?, ?, ?, ?, ?, ?)');
  // Off-P&L categories sort after the rest, as they always have.
  const add = (kind: 'income' | 'expense') => (c: SeedCategory, i: number) =>
    cat.run(c.name, kind, c.class ?? 'pnl', c.class ? 90 + i : i, c.taxCode, c.reportLine ?? null, c.itcPct ?? 100);
  seeded.income.forEach(add('income'));
  seeded.expense.forEach(add('expense'));
  cat.finalize();

  // The same title a new template starts with. Unregistered books print the plain one.
  db.prepare('UPDATE invoice_templates SET title = ? WHERE is_default = 1').run(profile.invoiceTitle(true));

  const today = new Date().toISOString().slice(0, 10);
  db.prepare('INSERT INTO trading_names (name, is_default) VALUES (?, 1)').run(setup.tradingName?.trim() || setup.name);
  db.prepare("INSERT INTO accounts (name, kind, opening_date, sort) VALUES ('Business Account', 'bank', ?, 0)").run(today);
}
