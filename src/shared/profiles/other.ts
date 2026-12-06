import { seedCategories, type CountryProfile, type CountryTax } from '../countryTypes';

/**
 * Builds the effective tax settings for Generic / Other country books, applying
 * the user's chosen tax name and whether purchase tax is claimable.
 */
export function genericTax(name = 'Tax', claimable = true): CountryTax {
  const label = name.trim() || 'Tax';
  return {
    name: label,
    short: label,
    authority: 'your tax authority',
    balanceSheetNote: claimable
      ? `${label} is what you've collected less what you've claimed on purchases and paid.`
      : `${label} is what you've collected on sales less what you've paid.`,
    reportTile: {
      to: '/reports/tax-return',
      title: `${label} summary`,
      body: claimable
        ? `Sales, purchases, ${label} collected and claimed for a filing period.`
        : `Taxable and non-taxable sales and ${label} collected for a filing period.`,
    },
    registered: {
      label: `Track ${label}`,
      help: claimable
        ? `Tracks ${label} on sales and purchases and prepares a period summary.`
        : `Charges ${label} on taxable sales and totals what you collected.`,
    },
    defaultRatePpm: 0,
    rateEditable: true,
    nameEditable: true,
    claimableEditable: true,
    pricesIncludeTax: false,
    spellOut: false,
    adjustmentNote: false,
    codes: claimable ? ['GST', 'ZER', 'EXE', 'NTR'] : ['TAX', 'NON', 'NTR'],
    defaultCode: claimable ? { sales: 'GST', purchases: 'GST' } : { sales: 'TAX', purchases: 'NTR' },
    codeLabels: claimable
      ? {
          GST: { label, help: `Taxed at your ${label} rate` },
          ZER: { label: 'Zero-rated', help: `${label} at 0%, such as exports` },
          EXE: { label: 'Exempt', help: `No ${label} charged or claimed` },
          NTR: { label: 'Not reportable', help: 'Left off the tax summary: owner drawings, loans, tax payments' },
        }
      : {
          TAX: { label: 'Taxable', help: `${label} charged at your rate` },
          NON: { label: 'Not taxable', help: `No ${label} charged` },
          NTR: { label: 'Not reportable', help: 'Left off the tax summary' },
        },
    defaultBasis: 'cash',
    account: label,
    report: 'generic-tax',
    frequencies: [
      { value: 'monthly', label: 'Monthly' },
      { value: 'two-monthly', label: '2-monthly' },
      { value: 'quarterly', label: 'Quarterly' },
      { value: 'six-monthly', label: '6-monthly' },
      { value: 'annual', label: 'Annually' },
    ],
    defaultFrequency: 'quarterly',
  };
}

export const OTHER_PROFILE: CountryProfile = {
  code: 'OTHER',
  name: 'Other country',
  summary: 'Pick your own currency, financial year and optional tax name and rate. Core bookkeeping without country-specific tax forms.',
  currency: 'USD',
  currencyEditable: true,
  fiscalYearStart: '01-01',
  dateOrder: 'dmy',
  paperSize: 'a4',
  distanceUnit: 'km',
  features: {
    incomeReturn: null,
    mileage: false,
    assets: false,
    withholding: null,
    contractorReport: null,
    estimatedTax: null,
  },
  taxId: { label: 'Tax ID', placeholder: 'e.g. VAT or tax registration number', check: () => null },
  contactTaxId: {
    label: 'Tax ID',
    placeholder: 'Optional tax registration number',
    customers: true,
    vendors: true,
    showOnInvoice: true,
    check: () => null,
  },
  tax: genericTax('Tax', true),
  invoiceTitle: () => 'Invoice',
  categories: seedCategories({
    codes: { 'Interest Income': 'EXE', 'Bank Fees': 'EXE' },
    fallback: { income: 'GST', expense: 'GST' },
    taxPayment: 'Tax Payment',
    taxRefund: 'Tax Refund',
  }),
};
