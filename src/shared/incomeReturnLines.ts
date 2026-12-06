// The business income summary on each country's income tax return, for
// mapping categories to: Australia's business and professional items schedule
// (item P8, non-primary production), New Zealand's IR10 financial statements
// summary. The US has Schedule C (scheduleC.ts). A category's report_line
// holds one of these keys.
//
// AU: Business and professional items schedule instructions 2026 (NAT 2543).
// The letters K and M are each used twice in P8 (stock and expenses), so
// lines are keyed by name, and the letter shown beside it.

import { ESTIMATED_TAX_KEY } from './scheduleC';

export interface ReturnLine {
  key: string;
  /** The label or box: 'J', '14'. */
  code: string;
  label: string;
  kind: 'income' | 'expense';
  /** Cost of sales: purchases go here, between opening and closing stock. */
  costOfSales?: boolean;
  help?: string;
}

export interface IncomeReturn {
  country: 'AU' | 'NZ' | 'GB' | 'CA';
  title: string;
  short: string;
  lines: ReturnLine[];
  /** The line car costs go on. */
  carKey: string;
  /** The line a home office claim goes on. */
  homeOfficeKey: string;
  /** Where income goes when a category isn't mapped. */
  defaults: { income: string; expense: string };
  checked: string;
  source: string;
}

export const AU_P8: IncomeReturn = {
  country: 'AU',
  title: 'Business and professional items (P8)',
  short: 'Business schedule',
  carKey: 'au-motor-vehicle',
  homeOfficeKey: 'au-other-expenses',
  defaults: { income: 'au-other-income', expense: 'au-other-expenses' },
  checked: '2026-11-03',
  source: 'https://www.ato.gov.au/forms-and-instructions/business-and-professional-items-schedule-2026-instructions/instructions-to-complete-the-bpi-schedule-2026',
  lines: [
    { key: 'au-no-abn', code: 'D', label: 'Gross payments where ABN not quoted', kind: 'income', help: 'Payments to you that had tax withheld because you gave no ABN.' },
    { key: 'au-voluntary', code: 'F', label: 'Gross payments – voluntary agreement', kind: 'income', help: 'Payments under a PAYG voluntary agreement to withhold.' },
    { key: 'au-labour-hire', code: 'O', label: 'Gross payments – labour hire or other specified payments', kind: 'income' },
    { key: 'au-government', code: 'H', label: 'Assessable government industry payments', kind: 'income', help: 'Grants, subsidies and fuel tax credits.' },
    { key: 'au-other-income', code: 'J', label: 'Other business income', kind: 'income', help: 'Sales and fees, before GST: most business income goes here.' },
    { key: 'au-purchases', code: 'L', label: 'Purchases and other costs', kind: 'expense', costOfSales: true, help: 'Trading stock and what goes into what you sell.' },
    { key: 'au-contractors', code: 'F', label: 'Contractor, sub-contractor and commission expenses', kind: 'expense' },
    { key: 'au-super', code: 'G', label: 'Superannuation expenses', kind: 'expense', help: "Super for employees. Your own goes on your personal return, not here." },
    { key: 'au-bad-debts', code: 'I', label: 'Bad debts', kind: 'expense' },
    { key: 'au-lease', code: 'J', label: 'Lease expenses', kind: 'expense', help: 'Leased cars and equipment.' },
    { key: 'au-rent', code: 'K', label: 'Rent expenses', kind: 'expense' },
    { key: 'au-interest', code: 'Q', label: 'Interest expenses within Australia', kind: 'expense' },
    { key: 'au-interest-overseas', code: 'R', label: 'Interest expenses overseas', kind: 'expense' },
    { key: 'au-depreciation', code: 'M', label: 'Depreciation expenses', kind: 'expense', help: 'Including the instant asset write-off.' },
    { key: 'au-motor-vehicle', code: 'N', label: 'Motor vehicle expenses', kind: 'expense', help: 'Car costs, or the cents per km claim from your trip log.' },
    { key: 'au-repairs', code: 'O', label: 'Repairs and maintenance', kind: 'expense' },
    { key: 'au-other-expenses', code: 'P', label: 'All other expenses', kind: 'expense', help: 'Everything else, including working from home.' },
  ],
};

export const NZ_IR10: IncomeReturn = {
  country: 'NZ',
  title: 'Financial statements summary (IR10)',
  short: 'IR10',
  carKey: 'nz-vehicle',
  homeOfficeKey: 'nz-home-office',
  defaults: { income: 'nz-other-income', expense: 'nz-other-expenses' },
  checked: '2026-11-03',
  source: 'https://www.ird.govt.nz/-/media/project/ir/home/documents/forms-and-guides/ir1---ir99/ir10/ir10.pdf',
  lines: [
    { key: 'nz-sales', code: '2', label: 'Sales and/or services', kind: 'income', help: 'Before GST if you are registered.' },
    { key: 'nz-interest', code: '7', label: 'Interest received', kind: 'income' },
    { key: 'nz-dividends', code: '8', label: 'Dividends received', kind: 'income' },
    { key: 'nz-rental', code: '9', label: 'Rental, lease and licence income', kind: 'income' },
    { key: 'nz-other-income', code: '10', label: 'Other income', kind: 'income' },
    { key: 'nz-purchases', code: '4', label: 'Purchases', kind: 'expense', costOfSales: true, help: 'Stock and what goes into what you sell.' },
    { key: 'nz-bad-debts', code: '12', label: 'Bad debts', kind: 'expense' },
    { key: 'nz-depreciation', code: '13', label: 'Depreciation', kind: 'expense', help: 'Including low-value assets written off.' },
    { key: 'nz-insurance', code: '14', label: 'Insurance', kind: 'expense', help: 'Not ACC levies: those go in other expenses.' },
    { key: 'nz-interest-expense', code: '15', label: 'Interest expense', kind: 'expense' },
    { key: 'nz-professional', code: '16', label: 'Professional and consulting fees', kind: 'expense', help: 'Accountant, lawyer, consultants.' },
    { key: 'nz-rates', code: '17', label: 'Rates', kind: 'expense' },
    { key: 'nz-rent', code: '18', label: 'Rental, lease and licence payments', kind: 'expense' },
    { key: 'nz-repairs', code: '19', label: 'Repairs and maintenance', kind: 'expense' },
    { key: 'nz-research', code: '20', label: 'Research and development', kind: 'expense' },
    { key: 'nz-associated', code: '21', label: "Associated persons' remuneration", kind: 'expense', help: 'Paying your partner or family.' },
    { key: 'nz-wages', code: '22', label: 'Salaries and wages paid to employees', kind: 'expense' },
    { key: 'nz-contractors', code: '23', label: 'Contractor and sub-contractor payments', kind: 'expense' },
    { key: 'nz-vehicle', code: '24', label: 'Other expenses: vehicle', kind: 'expense', help: 'Running costs at the business share, or the kilometre rate claim from your trip log. Part of Box 24.' },
    { key: 'nz-home-office', code: '24', label: 'Other expenses: home office', kind: 'expense', help: 'Part of Box 24.' },
    { key: 'nz-other-expenses', code: '24', label: 'Other expenses', kind: 'expense' },
  ],
};

export const UK_SA103: IncomeReturn = {
  country: 'GB',
  title: 'Self-employment summary (SA103)',
  short: 'SA103',
  carKey: 'uk-car-travel',
  homeOfficeKey: 'uk-rent-rates-power',
  defaults: { income: 'uk-turnover', expense: 'uk-other-expenses' },
  checked: '2026-11-03',
  source: 'https://www.gov.uk/government/publications/self-assessment-self-employment-full-sa103f',
  lines: [
    { key: 'uk-turnover', code: '15', label: 'Business turnover', kind: 'income', help: 'Sales, fees and takings before VAT (if registered).' },
    { key: 'uk-other-income', code: '16', label: 'Any other business income', kind: 'income', help: 'Grants, interest and other business income.' },
    { key: 'uk-cogs', code: '17', label: 'Cost of goods bought for resale or goods used', kind: 'expense', costOfSales: true },
    { key: 'uk-subcontractors', code: '18', label: 'Construction industry and subcontractor costs', kind: 'expense' },
    { key: 'uk-wages', code: '19', label: 'Wages, salaries and other staff costs', kind: 'expense' },
    { key: 'uk-car-travel', code: '20', label: 'Car, van and travel expenses', kind: 'expense', help: 'Travel costs, or HMRC mileage allowance (45p/25p per mile) from your trip log.' },
    { key: 'uk-rent-rates-power', code: '21', label: 'Rent, rates, power and insurance costs', kind: 'expense', help: 'Premises costs, utilities, insurance and simplified working from home.' },
    { key: 'uk-repairs', code: '22', label: 'Repairs and renewals of property and equipment', kind: 'expense' },
    { key: 'uk-phone-office', code: '23', label: 'Phone, fax, stationery and other office costs', kind: 'expense' },
    { key: 'uk-advertising', code: '24', label: 'Advertising and business entertainment costs', kind: 'expense', help: 'Note: client entertaining is generally disallowable for UK income tax.' },
    { key: 'uk-interest', code: '25', label: 'Interest on bank and other loans', kind: 'expense' },
    { key: 'uk-bank-charges', code: '26', label: 'Bank, credit card and other financial charges', kind: 'expense' },
    { key: 'uk-bad-debts', code: '27', label: 'Irrecoverable debts written off', kind: 'expense' },
    { key: 'uk-professional', code: '28', label: 'Accountancy, legal and other professional fees', kind: 'expense' },
    { key: 'uk-depreciation', code: '29', label: 'Depreciation and loss or profit on sale of assets', kind: 'expense', help: 'Traditional accounting only. Not allowable: put the same amount in box 44, and claim capital allowances instead.' },
    { key: 'uk-other-expenses', code: '30', label: 'Other business expenses', kind: 'expense' },
    // Capital allowances aren't expenses: SA103F takes them off net profit (box 47) in boxes 49 to 57.
    { key: 'uk-capital-allowances', code: '57', label: 'Total capital allowances (boxes 49 to 56)', kind: 'expense', help: 'Annual Investment Allowance, writing-down and balancing allowances from your asset register. On the cash basis, equipment other than cars can go in box 30 instead.' },
    { key: 'uk-balancing-charge', code: '59', label: 'Balancing charges', kind: 'income', help: 'When an asset is sold for more than its tax value: from your asset register.' },
  ],
};

export const CA_T2125: IncomeReturn = {
  country: 'CA',
  title: 'Statement of Business or Professional Activities (T2125)',
  short: 'T2125',
  carKey: 'ca-vehicle',
  homeOfficeKey: 'ca-home-office',
  defaults: { income: 'ca-sales', expense: 'ca-other-expenses' },
  checked: '2026-11-03',
  source: 'https://www.canada.ca/en/revenue-agency/services/forms-publications/forms/t2125.html',
  lines: [
    { key: 'ca-sales', code: '8000', label: 'Gross sales, commissions or fees', kind: 'income', help: 'Before GST/HST and provincial sales taxes.' },
    { key: 'ca-other-income', code: '8230', label: 'Other income', kind: 'income', help: 'Grants, subsidies, interest and other business income.' },
    { key: 'ca-purchases', code: '8320', label: 'Purchases during the year (cost of goods sold)', kind: 'expense', costOfSales: true },
    { key: 'ca-advertising', code: '8521', label: 'Advertising', kind: 'expense' },
    { key: 'ca-meals', code: '8523', label: 'Meals and entertainment', kind: 'expense', help: 'Generally 50% deductible for income tax.' },
    { key: 'ca-bad-debts', code: '8590', label: 'Bad debts', kind: 'expense' },
    { key: 'ca-insurance', code: '8690', label: 'Insurance', kind: 'expense' },
    { key: 'ca-interest', code: '8710', label: 'Interest and bank charges', kind: 'expense' },
    { key: 'ca-taxes-licences', code: '8760', label: 'Business taxes, licences and memberships', kind: 'expense' },
    { key: 'ca-office', code: '8810', label: 'Office expenses', kind: 'expense' },
    { key: 'ca-supplies', code: '8811', label: 'Office stationery and supplies', kind: 'expense' },
    { key: 'ca-professional', code: '8860', label: 'Legal, accounting and other professional fees', kind: 'expense' },
    { key: 'ca-subcontracts', code: '8871', label: 'Management and administration / Subcontracts', kind: 'expense' },
    { key: 'ca-rent', code: '8910', label: 'Rent', kind: 'expense' },
    { key: 'ca-repairs', code: '8960', label: 'Maintenance and repairs', kind: 'expense' },
    { key: 'ca-wages', code: '9060', label: 'Salaries, wages and benefits', kind: 'expense' },
    { key: 'ca-travel', code: '9200', label: 'Travel expenses', kind: 'expense' },
    { key: 'ca-utilities', code: '9220', label: 'Utilities', kind: 'expense' },
    { key: 'ca-telephone', code: '9225', label: 'Telephone and utilities / Software', kind: 'expense' },
    { key: 'ca-vehicle', code: '9281', label: 'Motor vehicle expenses (not including CCA)', kind: 'expense', help: 'Business share of actual vehicle expenses, or trip log benchmark.' },
    { key: 'ca-cca', code: '9936', label: 'Capital cost allowance (CCA)', kind: 'expense', help: 'Posted from your Asset register.' },
    { key: 'ca-home-office', code: '9945', label: 'Business-use-of-home expenses', kind: 'expense' },
    { key: 'ca-other-expenses', code: '9270', label: 'Other expenses', kind: 'expense' },
  ],
};

export const INCOME_RETURNS = { AU: AU_P8, NZ: NZ_IR10, GB: UK_SA103, CA: CA_T2125 } as const;

export function incomeReturnFor(country: string): IncomeReturn | null {
  if (country === 'AU') return AU_P8;
  if (country === 'NZ') return NZ_IR10;
  if (country === 'GB') return UK_SA103;
  if (country === 'CA') return CA_T2125;
  return null;
}

/** Is `key` a line on this country's return, for a category of this kind? The estimated-tax marker is allowed too. */
export function isReturnLine(country: string, key: unknown, kind: 'income' | 'expense'): key is string {
  if (key === ESTIMATED_TAX_KEY) return false;
  return !!incomeReturnFor(country)?.lines.some((l) => l.key === key && l.kind === kind);
}
