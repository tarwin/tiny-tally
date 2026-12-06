import { CA_OTHER_TAX, CA_PROVINCES, CA_RATES, businessNumberError, isCaProvince } from '../canada';
import { seedCategories, type CountryProfile } from '../countryTypes';

export const CA_PROFILE: CountryProfile = {
  code: 'CA',
  name: 'Canada',
  summary: "GST/HST at the rate for the customer's province, with return figures. No income tax tools, and PST and QST aren't tracked.",
  currency: 'CAD',
  // Sole proprietors generally keep a calendar year.
  fiscalYearStart: '01-01',
  dateOrder: 'mdy',
  paperSize: 'letter',
  distanceUnit: 'km',
  features: {
    incomeReturn: null,
    mileage: false,
    assets: false,
    withholding: null,
    contractorReport: null,
    estimatedTax: null,
  },
  subdivisions: {
    label: 'Province or territory',
    blankLabel: 'Not set',
    options: CA_PROVINCES,
    check: isCaProvince,
    homeHelp: (code) =>
      CA_OTHER_TAX[code]
        ? `Tiny Tally tracks GST/HST only. ${CA_OTHER_TAX[code]} isn't tracked here, so keep it separately if you're registered for it.`
        : 'Where the business is. Purchases start at this rate.',
  },
  taxId: { label: 'Business Number', placeholder: '123456789 RT 0001', check: businessNumberError },
  contactTaxId: {
    label: 'Business Number',
    placeholder: '123456789 RT 0001',
    help: 'Optional CRA Business Number / GST/HST account.',
    customers: true,
    vendors: true,
    showOnInvoice: false,
    domesticOnly: true,
    check: businessNumberError,
  },
  tax: {
    name: 'GST/HST',
    short: 'GST/HST',
    authority: 'the CRA',
    balanceSheetNote: "GST/HST is what you've collected less your input tax credits and what you've paid.",
    reportTile: {
      to: '/reports/tax-return',
      title: 'GST/HST return',
      body: 'Your return lines (101 to 115), ready to type into GST/HST NETFILE or My Business Account.',
    },
    registered: { label: 'Registered for GST/HST', help: "Charges GST or HST by your customer's province, tracks your input tax credits and prepares your GST/HST return figures." },
    defaultRatePpm: 50_000,
    rateEditable: false,
    pricesIncludeTax: false,
    spellOut: false,
    adjustmentNote: false,
    codes: ['GST', 'ZER', 'EXE', 'NTR'],
    defaultCode: { sales: 'GST', purchases: 'GST' },
    codeLabels: {
      GST: { label: 'GST/HST', help: "Charged or paid at the rate on the line: on a sale, the rate for the customer's province" },
      ZER: { label: 'Zero-rated', help: 'Taxed at 0%: exports and other listed supplies. Not every service to a customer abroad qualifies.' },
      EXE: { label: 'Exempt', help: 'No GST/HST and no credits, such as interest and most financial services' },
      NTR: { label: 'Not reportable', help: 'Left off the return: owner drawings, loans, tax payments' },
    },
    lineRates: CA_RATES,
    rateFollowsPlace: true,
    accrualOnly: true,
    defaultBasis: 'accrual',
    account: 'GST/HST',
    report: 'ca-gst',
    threshold: {
      amount: 3_000_000,
      window: '4q',
      noticeDays: 29,
      note: 'Small suppliers must register once taxable sales exceed $30,000 over four consecutive calendar quarters (or a single quarter).',
    },
    frequencies: [
      { value: 'annual', label: 'Annually', description: 'What the CRA assigns at $1.5 million of taxable sales or less.' },
      { value: 'quarterly', label: 'Quarterly', description: 'Assigned over $1.5 million, or by choice.' },
      { value: 'monthly', label: 'Monthly', description: 'Assigned over $6 million, or by choice.' },
    ],
    defaultFrequency: 'annual',
  },
  invoiceTitle: () => 'Invoice',
  categories: seedCategories({
    codes: { 'Interest Income': 'EXE', 'Bank Fees': 'EXE', Insurance: 'EXE', 'Taxes & Licences': 'NTR' },
    fallback: { income: 'GST', expense: 'GST' },
    taxPayment: 'GST/HST Payment',
    taxRefund: 'GST/HST Refund',
    // CRA limits ITCs on meals & entertainment to 50%.
    itcPcts: { 'Meals & Entertainment': 50 },
  }),
};
