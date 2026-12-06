import { einError, seedCategories, tidyTin, tinError, type CountryProfile } from '../countryTypes';
import { US_STATES, US_STATE_MAP } from '../usStates';

export const US_PROFILE: CountryProfile = {
  code: 'US',
  name: 'United States',
  summary: 'Sales tax totals, Schedule C, estimated tax, 1099-NEC, mileage and an asset register.',
  currency: 'USD',
  fiscalYearStart: '01-01',
  dateOrder: 'mdy',
  paperSize: 'letter',
  distanceUnit: 'mi',
  features: {
    incomeReturn: 'schedule-c',
    mileage: true,
    assets: true,
    withholding: null,
    contractorReport: '1099-nec',
    estimatedTax: '1040-es',
  },
  subdivisions: {
    label: 'State',
    blankLabel: 'Not set',
    options: US_STATES.map((s) => ({ code: s.code, name: s.name })),
    check: (code) => code in US_STATE_MAP,
    homeHelp: () => 'Where the business is. Sales into other states are checked against their sales tax thresholds.',
  },
  taxId: { label: 'EIN', placeholder: '12-3456789', check: einError },
  contactTaxId: {
    label: 'TIN (SSN or EIN)',
    placeholder: '12-3456789',
    customers: false,
    vendors: true,
    showOnInvoice: false,
    check: tinError,
    format: tidyTin,
  },
  tax: {
    name: 'Sales tax',
    short: 'tax',
    authority: 'your state',
    balanceSheetNote: "Sales tax payable is what you've collected less what you've paid the state.",
    reportTile: {
      to: '/reports/sales-tax',
      title: 'Sales tax',
      body: 'Taxable and non-taxable sales and the sales tax you collected, for your state return.',
    },
    registered: { label: 'Charge sales tax', help: 'Adds sales tax at your rate to taxable sales, and totals what you collected.' },
    // No sensible default: the rate depends on the state, county and city.
    defaultRatePpm: 0,
    rateEditable: true,
    pricesIncludeTax: false,
    spellOut: false,
    adjustmentNote: false,
    codes: ['TAX', 'NON', 'NTR'],
    // Sales tax paid on purchases isn't claimed back: it's part of the cost.
    defaultCode: { sales: 'TAX', purchases: 'NTR' },
    defaultBasis: 'cash',
    account: 'Sales tax payable',
    report: 'us-sales-tax',
    frequencies: [
      { value: 'monthly', label: 'Monthly' },
      { value: 'quarterly', label: 'Quarterly' },
      { value: 'annual', label: 'Annually' },
    ],
    defaultFrequency: 'quarterly',
  },
  invoiceTitle: () => 'Invoice',
  categories: seedCategories({
    codes: { 'Interest Income': 'NON', 'Other Income': 'NON' },
    fallback: { income: 'TAX', expense: 'NTR' },
    taxPayment: 'Sales Tax Payment',
    // Equipment is either expensed as supplies ($2,500 or less an item,
    // the de minimis safe harbor) or bought as an asset and depreciated
    // through Form 4562; neither is "other expenses".
    extraExpenses: ['Car & Truck', 'Supplies', 'Small Equipment', 'Merchant Fees', 'Cost of Goods Sold'],
    withoutExpenses: ['Equipment'],
    // The owner's own health insurance and retirement plan go on
    // Schedule 1, not Schedule C (lines 15 and 19 are for the business
    // and its employees).
    offExpenses: [
      { name: 'Equipment & Assets', class: 'asset' },
      { name: "Owner's Health Insurance", class: 'owner' },
      { name: "Owner's Retirement Contributions", class: 'owner' },
    ],
    lines: {
      Sales: 'gross-receipts',
      Services: 'gross-receipts',
      'Interest Income': 'other-income',
      'Other Income': 'other-income',
      'Advertising & Marketing': 'advertising',
      'Car & Truck': 'car-truck',
      Contractors: 'contract-labor',
      Insurance: 'insurance',
      'Professional Fees': 'legal-professional',
      'Office Supplies': 'office',
      'Software & Subscriptions': 'office',
      Rent: 'rent-property',
      Supplies: 'supplies',
      'Taxes & Licences': 'taxes-licenses',
      Travel: 'travel',
      'Meals & Entertainment': 'meals',
      Utilities: 'utilities',
      'Bank Fees': 'other-expenses',
      'Merchant Fees': 'commissions',
      'Small Equipment': 'supplies',
      'Cost of Goods Sold': 'cogs-purchases',
      // Not a Schedule C line: marks where estimated tax payments go (scheduleC.ts).
      'Income Tax Payment': 'estimated-tax',
      'Uncategorised Expense': 'other-expenses',
    },
  }),
};
