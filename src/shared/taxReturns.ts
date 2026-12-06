// The tax returns the books prepare, described as data: which boxes there
// are, which ones the person types in, and how the totals and the amount to
// pay come out. One screen (TaxReturn.vue) shows any of them; the backend
// works out the figures (reports.ts) and stores what was lodged.
//
// Forms and rules change over time, so each form belongs to a dated rule
// set (RETURN_RULES) that says which periods it's for and what official
// guidance it was checked against. A saved return records its rule set.
// Periods past `checkedUntil` get a warning, and lodging them needs the
// person to say they've checked the figures: update the app, or re-check
// the guidance and move the date on (RELEASING.md).
// No tjs:* imports and no Intl here: this file ships in both.

import { inItcSetOff, roundRupee } from './india';

export type ReturnKind = 'bas' | 'nz-gst' | 'in-gst' | 'ca-gst' | 'uk-vat' | 'sg-gst' | 'ie-vat' | 'za-vat' | 'us-sales-tax' | 'generic-tax';

/** Worked out from transactions, in cents, keyed by box. */
export type ReturnFigures = Record<string, number>;
/** Typed in by the person, in cents, keyed by box. */
export type ReturnInputs = Record<string, number>;

export interface ReturnRow {
  /** The box or label on the form: 'G1', '5'. */
  code: string;
  label: string;
  help?: string;
  value: number;
  /** Set when the person types this one in. */
  input?: string;
  /** Starts a new section with this heading. */
  section?: string;
  grand?: boolean;
  /** Shown for reference only: not a box on the form being lodged. */
  info?: boolean;
}

export interface ReturnForm {
  kind: ReturnKind;
  /** 'Business Activity Statement' */
  title: string;
  /** 'BAS': in buttons and messages. */
  short: string;
  /** Who it's lodged with: 'the ATO'. */
  authority: string;
  /** Where it's lodged, for the help text. */
  lodgeWhere: string;
  /** Boxes typed in by hand. */
  inputs: { key: string; label: string }[];
  /** Adjustments worked out on a calculation sheet (NZ: IR372, into Boxes 9 and 13). */
  adjustments?: AdjustmentDef[];
  /** Codes to filter the transactions by. */
  filters: string[];
  /** Lodged in whole dollars, cents dropped (the ATO). */
  wholeDollars: boolean;
  /** Sent through other software, so the figures export as a file (HMRC: no copying by hand). */
  exportsFigures?: boolean;
  rows(f: ReturnFigures, inputs: ReturnInputs): ReturnRow[];
  /** What's owed: positive to pay, negative for a refund. */
  net(f: ReturnFigures, inputs: ReturnInputs): number;
  /** Two figures for a quick look: tax on sales, tax on purchases. */
  headline(f: ReturnFigures): { label: string; value: number }[];
  /** The steps shown beside the form. */
  steps: string[];
  note: string;
}

/** The ATO drops cents; every box is worked out in whole dollars. */
const dollars = (cents: number) => Math.trunc(cents / 100) * 100;

const BAS: ReturnForm = {
  kind: 'bas',
  title: 'Business Activity Statement',
  short: 'BAS',
  authority: 'the ATO',
  lodgeWhere: 'the ATO Business Portal, online services or your agent',
  inputs: [
    { key: 'w1', label: 'W1' },
    { key: 'w2', label: 'W2' },
    { key: 't7', label: 'T7' },
  ],
  filters: ['G1', 'G2', 'G3', 'G4', 'G10', 'G11', '1A', '1B'],
  wholeDollars: true,
  // Simpler BAS: G1, 1A and 1B only. It's the ATO's method for GST turnover
  // under $10 million, whatever the reporting frequency, so every sole trader.
  rows(f, inputs) {
    const a8 = dollars(f['1A']) + dollars(inputs.w2 ?? 0) + dollars(f.W4 ?? 0) + dollars(inputs.t7 ?? 0);
    const b8 = dollars(f['1B']);
    const nine = a8 - b8;
    return [
      { section: 'GST on sales and purchases', code: 'G1', label: 'Total sales', help: 'Including GST, and including GST-free and export sales', value: f.G1 },
      { code: '1A', label: 'GST on sales', value: f['1A'] },
      { code: '1B', label: 'GST on purchases', value: f['1B'] },
      { section: 'PAYG withholding and instalments', code: 'W1', label: 'Total salary, wages and other payments', value: inputs.w1 ?? 0, input: 'w1' },
      { code: 'W2', label: 'Amounts withheld from payments at W1', value: inputs.w2 ?? 0, input: 'w2' },
      ...(f.W4 ? [{ code: 'W4', label: 'Amounts withheld where no ABN is quoted', help: 'From bill payments with no-ABN tax withheld', value: f.W4 }] : []),
      { code: 'T7', label: 'PAYG income tax instalment', value: inputs.t7 ?? 0, input: 't7' },
      { section: 'Summary', code: '8A', label: `Amounts you owe the ATO (1A + W2${f.W4 ? ' + W4' : ''} + T7)`, value: a8 },
      { code: '8B', label: 'Amounts the ATO owes you (1B)', value: b8 },
      { code: '9', label: nine >= 0 ? 'Payable to the ATO' : 'Refund from the ATO', value: Math.abs(nine), grand: true },
      // The full BAS labels, for a look at where G1 and 1B come from. Not lodged.
      { section: 'For reference: full BAS labels, not on Simpler BAS', code: 'G2', label: 'Export sales', value: f.G2 ?? 0, info: true },
      { code: 'G3', label: 'Other GST-free sales', value: f.G3 ?? 0, info: true },
      { code: 'G4', label: 'Input taxed sales', value: f.G4 ?? 0, info: true },
      { code: 'G10', label: 'Capital purchases', help: 'Including GST', value: f.G10 ?? 0, info: true },
      { code: 'G11', label: 'Non-capital purchases', help: 'Including GST', value: f.G11 ?? 0, info: true },
    ];
  },
  net: (f, inputs) => dollars(f['1A']) + dollars(inputs.w2 ?? 0) + dollars(f.W4 ?? 0) + dollars(inputs.t7 ?? 0) - dollars(f['1B']),
  headline: (f) => [
    { label: 'GST on sales (1A)', value: f['1A'] },
    { label: 'GST credits (1B)', value: f['1B'] },
  ],
  steps: [
    'Check the figures. Click through the transactions below if something looks off.',
    'Enter wages (W1, W2) and any PAYG instalment (T7) if they apply to you.',
    'Copy the figures into the ATO Business Portal, or send them to your agent.',
  ],
  note:
    'Amounts are in whole dollars with cents dropped, as the ATO asks. Sales include GST. This is Simpler BAS (G1, 1A and 1B), ' +
    'for GST turnover under $10 million. The full labels (G2, G3, G4, G10, G11) are shown at the end for reference only, and the transactions below can be filtered by them.',
};

/** GST in a GST-inclusive amount at 15%: three twenty-thirds (IR375). */
export const threeTwentyThirds = (cents: number) => Math.round((cents * 3) / 23);

// The GST101A, boxes 5 to 15, as laid out in IR375 (March 2026).
const NZ_GST: ReturnForm = {
  kind: 'nz-gst',
  title: 'GST return',
  short: 'GST return',
  authority: 'IRD',
  lodgeWhere: 'myIR or your tax agent',
  // Boxes 9 and 13 come from the adjustments, not typed in directly.
  inputs: [],
  adjustments: [],
  filters: ['5', '6', '11'],
  wholeDollars: false,
  rows(f, inputs) {
    const b = nzBoxes(f, inputs);
    return [
      { section: 'GST on your sales and income', code: '5', label: 'Total sales and income', help: 'Including GST and any zero-rated supplies', value: b[5] },
      { code: '6', label: 'Zero-rated supplies included in Box 5', value: b[6] },
      { code: '7', label: 'Box 5 less Box 6', value: b[7] },
      { code: '8', label: 'GST on sales (Box 7 × 3 ÷ 23)', value: b[8] },
      { code: '9', label: 'Adjustments from your calculation sheet', help: 'See GST adjustments below', value: b[9] },
      { code: '10', label: 'Total GST collected on sales and income', value: b[10] },
      { section: 'GST on your purchases and expenses', code: '11', label: 'Total purchases and expenses', help: 'Including GST, excluding imported goods', value: b[11] },
      { code: '12', label: 'GST on purchases (Box 11 × 3 ÷ 23)', value: b[12] },
      { code: '13', label: 'Credit adjustments from your calculation sheet', help: 'See GST adjustments below', value: b[13] },
      { code: '14', label: 'Total GST credit for purchases and expenses', value: b[14] },
      { section: 'Summary', code: '15', label: b[15] >= 0 ? 'GST to pay' : 'GST refund', value: Math.abs(b[15]), grand: true },
    ];
  },
  net: (f, inputs) => nzBoxes(f, inputs)[15],
  headline: (f) => [
    { label: 'GST on sales (Box 8)', value: threeTwentyThirds(f['5'] - f['6']) },
    { label: 'GST credits (Box 12)', value: threeTwentyThirds(f['11']) },
  ],
  steps: [
    'Check the figures. Click through the transactions below if something looks off.',
    'Add any GST adjustments, such as private use, entertainment or GST paid to Customs. They fill in Boxes 9 and 13.',
    'Copy the figures into myIR, or send them to your tax agent.',
  ],
  note:
    'Sales and purchases include GST. Exempt supplies, such as interest and residential rent, are left off. ' +
    'GST is worked out as 3/23 of the totals, as the return does, so it can differ by a few cents from the GST on each invoice.',
};

function nzBoxes(f: ReturnFigures, inputs: ReturnInputs) {
  const b5 = f['5'], b6 = f['6'], b7 = b5 - b6, b8 = threeTwentyThirds(b7), b9 = inputs.box9 ?? 0, b10 = b8 + b9;
  const b11 = f['11'], b12 = threeTwentyThirds(b11), b13 = inputs.box13 ?? 0, b14 = b12 + b13;
  return { 5: b5, 6: b6, 7: b7, 8: b8, 9: b9, 10: b10, 11: b11, 12: b12, 13: b13, 14: b14, 15: b10 - b14 };
}

// ---- NZ GST adjustments ------------------------------------------------------
// The lines of IRD's calculation sheet (IR372), without the 12.5%-rate lines
// that no longer apply. Debit adjustments add to Box 9, credit adjustments
// to Box 13. Each is worked out one of three ways:
//   percent    a share of the GST claimed on one category (private use)
//   inclusive  3/23 of a GST-inclusive amount (a bad debt written off)
//   gst        the GST itself, worked out elsewhere (a Customs invoice)

export type AdjustmentType =
  | 'private-use' | 'entertainment' | 'exempt-use' | 'asset-private' | 'kept-assets' | 'basis-change' | 'other-debit'
  | 'business-use' | 'private-asset' | 'customs' | 'bad-debt' | 'basis-change-credit' | 'other-credit';

export interface AdjustmentDef {
  type: AdjustmentType;
  box: '9' | '13';
  label: string;
  help: string;
  how: 'percent' | 'inclusive' | 'gst';
  /** A share that's set by law (entertainment: 50%). */
  fixedPercent?: number;
  /** Worked out on the financial year to date rather than the period. */
  yearToDate?: boolean;
}

export const NZ_ADJUSTMENTS: AdjustmentDef[] = [
  { type: 'private-use', box: '9', how: 'percent', label: 'Private use of business goods and services', help: 'The private share of GST you claimed on a category, such as a phone or vehicle used partly privately.' },
  { type: 'entertainment', box: '9', how: 'percent', fixedPercent: 50, yearToDate: true, label: 'Entertainment expenses', help: 'Half the GST claimed on business entertainment for the year. Once a year, in the return that ends at your balance date.' },
  { type: 'exempt-use', box: '9', how: 'percent', label: 'Goods and services used to make exempt supplies', help: 'The share of GST claimed on a category that was used for exempt supplies, such as residential rent.' },
  { type: 'asset-private', box: '9', how: 'gst', label: 'Business assets used privately', help: 'A one-off adjustment when a business asset moves to private use.' },
  { type: 'kept-assets', box: '9', how: 'gst', label: 'Assets kept after ceasing to be registered', help: 'GST on the market value of business assets you keep when you deregister.' },
  { type: 'basis-change', box: '9', how: 'gst', label: 'Change of accounting basis', help: 'From the change of basis calculation.' },
  { type: 'other-debit', box: '9', how: 'inclusive', label: 'Other', help: 'Barter, bad debts recovered, exported second-hand goods, insurance payments received. Enter the amount including GST.' },
  { type: 'business-use', box: '13', how: 'gst', label: 'Business use of private or exempt goods and services', help: 'GST on the business share of things bought privately or for exempt supplies.' },
  { type: 'private-asset', box: '13', how: 'gst', label: 'Private assets used for business', help: 'A one-off adjustment for a private asset brought into the business.' },
  { type: 'customs', box: '13', how: 'gst', label: 'GST paid to Customs on imports', help: 'The GST shown on Customs’ invoices. Imported goods stay out of Box 11.' },
  { type: 'bad-debt', box: '13', how: 'inclusive', label: 'Bad debts written off', help: 'A customer who won’t pay an invoice you’ve already returned GST on. Enter the amount written off, including GST.' },
  { type: 'basis-change-credit', box: '13', how: 'gst', label: 'Change of accounting basis', help: 'From the change of basis calculation.' },
  { type: 'other-credit', box: '13', how: 'gst', label: 'Other credits', help: 'Late claims and other credit adjustments.' },
];
NZ_GST.adjustments = NZ_ADJUSTMENTS;

export const ADJUSTMENT_MAP: Record<string, AdjustmentDef> = Object.fromEntries(NZ_ADJUSTMENTS.map((a) => [a.type, a]));

export interface Adjustment {
  type: AdjustmentType;
  description: string;
  /** cents: GST-inclusive (inclusive) or the GST itself (gst). */
  amount?: number;
  categoryId?: number | null;
  /** 0–100 (percent). */
  percent?: number;
  /** The GST it comes to, set when saved. */
  gst?: number;
}

/** What percent adjustments are worked out from: GST-inclusive purchases (Box 11) per category. */
export interface AdjustmentContext {
  period: Record<number, number>;
  yearToDate: Record<number, number>;
}

export function adjustmentGst(a: Adjustment, ctx: AdjustmentContext) {
  const def = ADJUSTMENT_MAP[a.type];
  if (!def) return 0;
  if (def.how === 'gst') return Math.round(a.amount ?? 0);
  if (def.how === 'inclusive') return threeTwentyThirds(a.amount ?? 0);
  const base = (def.yearToDate ? ctx.yearToDate : ctx.period)[a.categoryId ?? -1] ?? 0;
  return Math.round((threeTwentyThirds(base) * (def.fixedPercent ?? a.percent ?? 0)) / 100);
}

/** Boxes 9 and 13 from the adjustments. */
export function adjustmentTotals(list: Adjustment[], ctx: AdjustmentContext) {
  let box9 = 0, box13 = 0;
  for (const a of list) {
    const gst = adjustmentGst(a, ctx);
    if (ADJUSTMENT_MAP[a.type]?.box === '9') box9 += gst;
    else box13 += gst;
  }
  return { box9, box13 };
}

// ---- rules by date --------------------------------------------------------------

export type RuleStatus = 'checked' | 'unchecked' | 'before';

export interface RuleSet {
  id: string;
  /** 'GST101A (April 2023)' */
  name: string;
  /** The official guidance it was checked against. */
  checkedAgainst: string;
  /** Periods ending on or after this use it. */
  from: string;
  /** Checked for periods ending up to this date; later ones get a warning. */
  checkedUntil: string;
  form: ReturnForm;
}

// India: a summary to file GSTR-1 and GSTR-3B from.
const IN_GST: ReturnForm = {
  kind: 'in-gst',
  title: 'GST summary',
  short: 'GST summary',
  authority: 'the GST portal',
  lodgeWhere: 'the GST portal or your accountant',
  inputs: [],
  filters: ['Taxable', 'Zero-rated', 'Exempt', 'Credits', 'RCM'],
  wholeDollars: false,
  rows(f) {
    const rcmTax = f.rcmTax ?? 0;
    const itcIgst = f.itcIgst ?? 0;
    const itcCgst = f.itcCgst ?? 0;
    const itcSgst = f.itcSgst ?? 0;
    const hasSplit = itcIgst > 0 || itcCgst > 0 || itcSgst > 0;
    const setOff = inItcSetOff({
      outIgst: f.igst ?? 0,
      outCgst: f.cgst ?? 0,
      outSgst: f.sgst ?? 0,
      itcIgst,
      itcCgst,
      itcSgst,
    });
    const net = inGstNet(f);
    return [
      { section: 'Sales (GSTR-3B Table 3.1)', code: 'Taxable', label: 'Taxable value of sales', value: f.taxable },
      { code: 'Zero-rated', label: 'Zero-rated sales and exports', value: f.zero },
      { code: 'Exempt', label: 'Exempt sales', value: f.exempt },
      { section: 'GST on sales', code: 'IGST', label: 'Integrated tax', value: f.igst },
      { code: 'CGST', label: 'Central tax', value: f.cgst },
      { code: 'SGST', label: 'State or UT tax', value: f.sgst },
      ...(rcmTax > 0 ? [{ code: '3.1(d)', label: 'Reverse charge (RCM) payable in cash', help: 'Must be paid via Electronic Cash Ledger (cannot be set off with ITC)', value: rcmTax }] : []),
      { section: 'Purchases & ITC (GSTR-3B Table 4)', code: 'Credits', label: 'Purchases with GST', help: 'Before GST', value: f.purchases },
      { code: 'ITC', label: 'Total input tax credit', help: 'Check the split by head against GSTR-2B on the portal', value: f.itc },
      ...(hasSplit
        ? [
            { code: 'ITC-I', label: 'ITC: Integrated tax (IGST)', value: itcIgst, info: true },
            { code: 'ITC-C', label: 'ITC: Central tax (CGST)', value: itcCgst, info: true },
            { code: 'ITC-S', label: 'ITC: State or UT tax (SGST)', value: itcSgst, info: true },
          ]
        : []),
      { section: 'Summary', code: 'Net', label: net >= 0 ? 'GST to pay (rounded to nearest rupee: Section 170)' : 'Credit carried forward', value: net >= 0 ? roundRupee(net) : Math.abs(net), grand: true },
      ...(hasSplit
        ? [
            { section: 'Rule 88A set-off (IGST credit used first)', code: 'Cash', label: 'Forward-charge cash payable after Rule 88A set-off', help: rcmTax > 0 ? 'Plus RCM payable in cash above' : 'IGST credit is applied before CGST and SGST credits', value: roundRupee(setOff.cashTotal), info: true },
            ...(setOff.carryTotal > 0 ? [{ code: 'Carry', label: 'ITC carried forward', value: setOff.carryTotal, info: true }] : []),
          ]
        : []),
    ];
  },
  net: (f) => inGstNet(f),
  headline: (f) => [
    { label: 'GST on sales', value: f.igst + f.cgst + f.sgst + (f.rcmTax ?? 0) },
    { label: 'Input tax credit', value: f.itc },
  ],
  steps: [
    'Check the figures and export GSTR-1 JSON for the GST Offline Tool or portal.',
    'Reconcile ITC by head (IGST/CGST/SGST) against GSTR-2B on the portal.',
    'File GSTR-3B (applying IGST credit first under Rule 88A) and pay any RCM and net cash tax.',
  ],
  note:
    'A summary from your books, not a filed return. Net payable is rounded to the nearest rupee per CGST Section 170. ' +
    'Mark blocked credits (Section 17(5), e.g. meals) as Exempt or set Claimable tax to 0% on the category.',
};

const inGstNet = (f: ReturnFigures) => f.igst + f.cgst + f.sgst + (f.rcmTax ?? 0) - f.itc;

// Canada: the lines of the GST/HST return, to type into NETFILE or My Business
// Account. Tax is reported on paid and unpaid invoices alike (RC4022), so these
// read the accrual ledger whatever the basis.
const caLine = (f: ReturnFigures, inputs: ReturnInputs) => {
  const l103 = f.quickMethod ? (f.quickRemittance ?? f['103']) : f['103'];
  const l106 = f.quickMethod ? (f.quickCredit ?? 0) : f['106'];
  const l105 = l103 + (inputs.l104 ?? 0);
  const l108 = l106 + (inputs.l107 ?? 0);
  const l109 = l105 - l108;
  return { l103, l105, l106, l108, l109, due: l109 - (inputs.l110 ?? 0) - (inputs.l111 ?? 0) };
};

const CA_GST: ReturnForm = {
  kind: 'ca-gst',
  title: 'GST/HST return',
  short: 'GST/HST return',
  authority: 'the CRA',
  lodgeWhere: 'GST/HST NETFILE, My Business Account or your accountant',
  inputs: [
    { key: 'l104', label: 'Line 104' },
    { key: 'l107', label: 'Line 107' },
    { key: 'l110', label: 'Line 110' },
    { key: 'l111', label: 'Line 111' },
  ],
  filters: ['101', '103', '106'],
  wholeDollars: false,
  rows(f, inputs) {
    const c = caLine(f, inputs);
    const hasProv = (f.provCollected ?? 0) !== 0 || (f.provCredits ?? 0) !== 0;
    const provNet = (f.provCollected ?? 0) - (f.provCredits ?? 0);
    return [
      { section: f.quickMethod ? 'Sales (CRA Quick Method)' : 'Sales', code: '101', label: f.quickMethod ? 'Sales and other revenue (tax-included under Quick Method)' : 'Sales and other revenue', help: f.quickMethod ? 'Includes GST/HST collected' : 'Before tax, including zero-rated and exempt supplies', value: f.quickMethod ? (f['101'] + f['103']) : f['101'] },
      { section: 'Net tax', code: '103', label: f.quickMethod ? 'Quick Method remittance (rate × tax-included sales)' : 'GST/HST collected or collectible', help: f.quickMethod ? 'Computed at your CRA Quick Method rate in Settings' : 'On paid and unpaid invoices', value: c.l103 },
      { code: '104', label: 'Adjustments to add', value: inputs.l104 ?? 0, input: 'l104' },
      { code: '105', label: 'Total GST/HST and adjustments (103 + 104)', value: c.l105 },
      { code: '106', label: f.quickMethod ? '1% Quick Method credit (first $30,000)' : 'Input tax credits', help: f.quickMethod ? 'Plus any capital-property ITCs in Line 107' : 'GST/HST paid or payable on purchases (50% on Meals & Entertainment)', value: c.l106 },
      { code: '107', label: 'Adjustments to deduct', value: inputs.l107 ?? 0, input: 'l107' },
      { code: '108', label: 'Total credits and adjustments (106 + 107)', value: c.l108 },
      { code: '109', label: 'Net tax (105 − 108)', value: c.l109 },
      { section: 'Payments and rebates', code: '110', label: 'Instalments paid', value: inputs.l110 ?? 0, input: 'l110' },
      { code: '111', label: 'Rebates', value: inputs.l111 ?? 0, input: 'l111' },
      { section: 'Summary', code: c.due >= 0 ? '115' : '114', label: c.due >= 0 ? 'To pay the CRA' : 'Refund from the CRA', value: Math.abs(c.due), grand: true },
      ...(hasProv
        ? [
            { section: 'Provincial sales tax (filed separately)', code: 'Prov-Out', label: 'Provincial tax collected (PST / RST / QST)', value: f.provCollected ?? 0, info: true },
            ...((f.provCredits ?? 0) !== 0 ? [{ code: 'Prov-In', label: 'Provincial input tax refunds (QST ITR)', value: f.provCredits ?? 0, info: true }] : []),
            { code: 'Prov-Net', label: provNet >= 0 ? 'Net provincial tax to remit' : 'Provincial tax refund', value: Math.abs(provNet), info: true },
          ]
        : []),
    ];
  },
  net: (f, inputs) => caLine(f, inputs).due,
  headline: (f) => [
    { label: 'GST/HST collected (103)', value: f.quickMethod ? (f.quickRemittance ?? f['103']) : f['103'] },
    { label: f.quickMethod ? 'Quick Method credit (106)' : 'Input tax credits (106)', value: f.quickMethod ? (f.quickCredit ?? 0) : f['106'] },
  ],
  steps: [
    'Check the figures. Click through the transactions below if something looks off.',
    'Enter any adjustments, instalments or rebates that apply to you.',
    'Type the figures into GST/HST NETFILE or My Business Account, or send them to your accountant.',
  ],
  note:
    'Federal GST/HST lines (101 to 115) exclude provincial PST/RST/QST, which are summarised separately below when provincial tax tracking is turned on in Settings. ' +
    'Meals & Entertainment defaults to 50% claimable ITC.',
};

// The UK's nine boxes (VAT Notice 700/12). Boxes 6 to 9 go in whole pounds.
const pounds = (pence: number) => Math.trunc(pence / 100) * 100;
const ukBox5 = (f: ReturnFigures, inputs: ReturnInputs) => f['1'] + (inputs.box2 ?? 0) - f['4'];

const UK_VAT: ReturnForm = {
  kind: 'uk-vat',
  title: 'VAT return',
  short: 'VAT return',
  authority: 'HMRC',
  lodgeWhere: 'bridging software recognised by HMRC, or your accountant',
  inputs: [
    { key: 'box2', label: 'Box 2' },
    { key: 'box8', label: 'Box 8' },
    { key: 'box9', label: 'Box 9' },
  ],
  filters: ['1', '4', '6', '7'],
  wholeDollars: false,
  exportsFigures: true,
  rows(f, inputs) {
    const box3 = f['1'] + (inputs.box2 ?? 0);
    const box5 = ukBox5(f, inputs);
    return [
      { section: 'VAT', code: '1', label: 'VAT due on sales and other outputs', value: f['1'] },
      { code: '2', label: 'VAT due on goods acquired from the EU', help: 'Northern Ireland only', value: inputs.box2 ?? 0, input: 'box2' },
      { code: '3', label: 'Total VAT due (Box 1 + Box 2)', value: box3 },
      { code: '4', label: 'VAT reclaimed on purchases and other inputs', value: f['4'] },
      { code: '5', label: box5 >= 0 ? 'Net VAT to pay HMRC' : 'Net VAT to reclaim from HMRC', value: Math.abs(box5), grand: true },
      { section: 'Values, excluding VAT, in whole pounds', code: '6', label: 'Total sales and other outputs', help: 'Including zero-rated, exempt and outside the scope', value: pounds(f['6']) },
      { code: '7', label: 'Total purchases and other inputs', value: pounds(f['7']) },
      { code: '8', label: 'Goods and related costs supplied to the EU', help: 'Northern Ireland only', value: pounds(inputs.box8 ?? 0), input: 'box8' },
      { code: '9', label: 'Goods and related costs acquired from the EU', help: 'Northern Ireland only', value: pounds(inputs.box9 ?? 0), input: 'box9' },
    ];
  },
  net: (f, inputs) => ukBox5(f, inputs),
  headline: (f) => [
    { label: 'VAT on sales (Box 1)', value: f['1'] },
    { label: 'VAT reclaimed (Box 4)', value: f['4'] },
  ],
  steps: [
    'Check the figures. Click through the transactions below if something looks off.',
    'Enter Boxes 2, 8 and 9 only if you move goods between Northern Ireland and the EU.',
    "Choose Export VAT figures, then send the file to HMRC with bridging software, or give it to your accountant. HMRC doesn't allow typing these in by hand unless you're exempt from Making Tax Digital.",
  ],
  note:
    "Boxes 6 to 9 are in whole pounds, with pence dropped. Reverse charge, the Flat Rate Scheme and partial exemption aren't worked out here: ask your accountant if they apply to you.",
};

const SG_GST: ReturnForm = {
  kind: 'sg-gst',
  title: 'GST Form F5',
  short: 'GST F5',
  authority: 'IRAS',
  lodgeWhere: 'IRAS myTax Portal',
  inputs: [],
  filters: ['1', '2', '3', '5', '6', '7'],
  wholeDollars: false,
  rows(f) {
    const b1 = f['1'] ?? 0;
    const b2 = f['2'] ?? 0;
    const b3 = f['3'] ?? 0;
    const b4 = b1 + b2 + b3;
    const b6 = f['6'] ?? 0;
    const b7 = f['7'] ?? 0;
    const b8 = b6 - b7;
    return [
      { section: 'Supplies (excluding GST)', code: '1', label: 'Total value of standard-rated supplies', value: b1 },
      { code: '2', label: 'Total value of zero-rated supplies', value: b2 },
      { code: '3', label: 'Total value of exempt supplies', value: b3 },
      { code: '4', label: 'Total value of supplies (Box 1 + Box 2 + Box 3)', value: b4 },
      { section: 'Purchases (excluding GST)', code: '5', label: 'Total value of taxable purchases', value: f['5'] ?? 0 },
      { section: 'GST', code: '6', label: 'Output tax due', value: b6 },
      { code: '7', label: 'Input tax and refunds claimed', value: b7 },
      { section: 'Summary', code: '8', label: b8 >= 0 ? 'Net GST to pay IRAS' : 'Net GST to claim from IRAS', value: Math.abs(b8), grand: true },
    ];
  },
  net: (f) => (f['6'] ?? 0) - (f['7'] ?? 0),
  headline: (f) => [
    { label: 'Output tax (Box 6)', value: f['6'] ?? 0 },
    { label: 'Input tax (Box 7)', value: f['7'] ?? 0 },
  ],
  steps: [
    'Review standard-rated, zero-rated and exempt supplies and taxable purchases below.',
    'Log in to IRAS myTax Portal and enter Boxes 1 to 8 on GST Form F5.',
    'Pay any net GST due within 1 month after the end of the accounting period.',
  ],
  note: 'IRAS GST Form F5 (9% standard rate from 1 January 2024). Boxes 1–5 exclude GST; Box 6–8 are GST amounts.',
};

const IE_VAT: ReturnForm = {
  kind: 'ie-vat',
  title: 'VAT3 return',
  short: 'VAT3',
  authority: 'Revenue',
  lodgeWhere: 'Revenue Online Service (ROS)',
  inputs: [
    { key: 'e1', label: 'E1 (EU goods supplied)' },
    { key: 'e2', label: 'E2 (EU goods acquired)' },
  ],
  filters: ['T1', 'T2', 'ES1', 'ES2'],
  wholeDollars: false,
  rows(f, inputs) {
    const t1 = f.T1 ?? 0;
    const t2 = f.T2 ?? 0;
    const net = t1 - t2;
    return [
      { section: 'VAT', code: 'T1', label: 'VAT on sales (including EU reverse-charge self-assessment)', value: t1 },
      { code: 'T2', label: 'VAT on purchases (including EU reverse-charge input credit)', value: t2 },
      { section: 'Summary', code: net >= 0 ? 'T3' : 'T4', label: net >= 0 ? 'VAT payable to Revenue' : 'VAT repayable by Revenue', value: Math.abs(net), grand: true },
      { section: 'EU trade & VIES', code: 'E1', label: 'Total goods to other EU countries', value: inputs.e1 ?? 0, input: 'e1' },
      { code: 'E2', label: 'Total goods from other EU countries', value: inputs.e2 ?? 0, input: 'e2' },
      { code: 'ES1', label: 'Total services supplied to other EU countries (VIES / RCS)', value: f.ES1 ?? 0, info: true },
      { code: 'ES2', label: 'Total services received from other EU countries (RC)', value: f.ES2 ?? 0, info: true },
    ];
  },
  net: (f) => (f.T1 ?? 0) - (f.T2 ?? 0),
  headline: (f) => [
    { label: 'VAT on sales (T1)', value: f.T1 ?? 0 },
    { label: 'VAT on purchases (T2)', value: f.T2 ?? 0 },
  ],
  steps: [
    'Review T1, T2 and EU B2B reverse-charge totals (ES1/ES2) below.',
    'File your VAT3 return on ROS by the 23rd of the following month (19th on paper).',
    'If ES1 is non-zero, also file a VIES statement with Revenue.',
  ],
  note: 'Irish Revenue VAT3 return. Reverse-charge B2B purchases (RC) self-assess 23% VAT into both T1 and T2 and record the net value in ES2.',
};

const ZA_VAT: ReturnForm = {
  kind: 'za-vat',
  title: 'VAT201 return',
  short: 'VAT201',
  authority: 'SARS',
  lodgeWhere: 'SARS eFiling',
  inputs: [],
  filters: ['1', '2', '3', '14', '15'],
  wholeDollars: false,
  rows(f) {
    const out = f['4'] ?? 0;
    const inp = (f['14'] ?? 0) + (f['15'] ?? 0);
    const net = out - inp;
    return [
      { section: 'Output tax', code: '1', label: 'Standard-rated supplies (including 15% VAT)', value: f['1'] ?? 0 },
      { code: '2', label: 'Zero-rated supplies', value: f['2'] ?? 0 },
      { code: '3', label: 'Exempt and non-supplies', value: f['3'] ?? 0 },
      { code: '4', label: 'Output tax (15/115 of Field 1)', value: out },
      { section: 'Input tax', code: '14', label: 'Input tax on capital goods', value: f['14'] ?? 0 },
      { code: '15', label: 'Input tax on other goods and services', value: f['15'] ?? 0 },
      { section: 'Summary', code: '20', label: net >= 0 ? 'VAT payable to SARS' : 'VAT refundable by SARS', value: Math.abs(net), grand: true },
    ];
  },
  net: (f) => (f['4'] ?? 0) - ((f['14'] ?? 0) + (f['15'] ?? 0)),
  headline: (f) => [
    { label: 'Output tax (Field 4)', value: f['4'] ?? 0 },
    { label: 'Input tax (Fields 14–15)', value: (f['14'] ?? 0) + (f['15'] ?? 0) },
  ],
  steps: [
    'Review standard-rated, zero-rated and exempt supplies and input tax claims below.',
    'Submit your VAT201 on SARS eFiling and pay by the last business day of the month following the tax period.',
  ],
  note: 'SARS VAT201 return at 15% VAT. Entertainment and motor car expenses are generally denied input VAT (mark them Exempt).',
};

const GENERIC_TAX: ReturnForm = {
  kind: 'generic-tax',
  title: 'Tax summary',
  short: 'Tax summary',
  authority: 'your tax authority',
  lodgeWhere: 'your tax authority portal or your accountant',
  inputs: [],
  filters: ['Sales', 'Non-taxable', 'Purchases'],
  wholeDollars: false,
  rows(f) {
    const net = (f.salesTax ?? 0) - (f.purchaseTax ?? 0);
    return [
      { section: 'Sales', code: 'Sales', label: 'Taxable sales (before tax)', value: f.taxableSales ?? 0 },
      { code: 'Non-taxable', label: 'Non-taxable or zero-rated sales', value: f.nonTaxableSales ?? 0 },
      { code: 'Output', label: 'Tax collected on sales', value: f.salesTax ?? 0 },
      ...(f.purchases || f.purchaseTax
        ? [
            { section: 'Purchases', code: 'Purchases', label: 'Purchases with tax (before tax)', value: f.purchases ?? 0 },
            { code: 'Input', label: 'Tax claimed on purchases', value: f.purchaseTax ?? 0 },
          ]
        : []),
      { section: 'Summary', code: 'Net', label: net >= 0 ? 'Net tax to pay' : 'Net tax refund / credit', value: Math.abs(net), grand: true },
    ];
  },
  net: (f) => (f.salesTax ?? 0) - (f.purchaseTax ?? 0),
  headline: (f) => [
    { label: 'Tax on sales', value: f.salesTax ?? 0 },
    { label: 'Tax on purchases', value: f.purchaseTax ?? 0 },
  ],
  steps: [
    'Check the figures and review the transactions below.',
    'Use these totals to complete your local tax return or send them to your accountant.',
  ],
  note: 'A generic summary from your transactions. Check local rounding and reporting rules with your accountant.',
};

const US_SALES_TAX: ReturnForm = {
  kind: 'us-sales-tax',
  title: 'Sales tax return',
  short: 'Sales tax return',
  authority: 'your state',
  lodgeWhere: "your state's sales tax portal",
  inputs: [],
  filters: ['TAX', 'NON'],
  wholeDollars: false,
  rows(f) {
    return [
      { section: 'Sales', code: 'Total', label: 'Total sales (before tax)', value: f.totalSales ?? 0 },
      { code: 'Taxable', label: 'Taxable sales', value: f.taxableSales ?? 0 },
      { code: 'Exempt', label: 'Non-taxable sales', value: f.nonTaxableSales ?? 0 },
      { section: 'Summary', code: 'Tax', label: 'Sales tax collected', value: f.taxCollected ?? 0, grand: true },
    ];
  },
  net: (f) => f.taxCollected ?? 0,
  headline: (f) => [
    { label: 'Taxable sales', value: f.taxableSales ?? 0 },
    { label: 'Sales tax collected', value: f.taxCollected ?? 0 },
  ],
  steps: [
    'Review taxable and non-taxable sales below, grouped by tax rate.',
    "File your state sales tax return in your state's online portal.",
  ],
  note: 'Marks the period as filed and locks transactions up to the period end.',
};

/** Oldest first. When a form changes, add a rule set with its own form; when re-checked, move checkedUntil on. */
export const RETURN_RULES: Record<ReturnKind, RuleSet[]> = {
  bas: [
    {
      id: 'bas-2017',
      name: 'BAS with Simpler BAS (from July 2017)',
      checkedAgainst: 'ATO pages on GST reporting methods and Simpler BAS, checked November 2026',
      from: '2017-07-01',
      checkedUntil: '2027-06-30',
      form: BAS,
    },
  ],
  'nz-gst': [
    {
      id: 'nz-gst101a-2023',
      name: 'GST101A (April 2023)',
      checkedAgainst: 'IRD GST guide IR375 (March 2026) and calculation sheet IR372',
      from: '2023-04-01',
      checkedUntil: '2027-03-31',
      form: NZ_GST,
    },
  ],
  'in-gst': [
    {
      id: 'in-gst-2017',
      name: 'GST summary (from July 2017)',
      checkedAgainst: 'CGST Rules 46 and 47 as reproduced by CBIC and third parties, checked November 2026',
      from: '2017-07-01',
      checkedUntil: '2027-03-31',
      form: IN_GST,
    },
  ],
  'ca-gst': [
    {
      id: 'ca-gst-2024',
      name: 'GST/HST return, filed online (from January 2024)',
      checkedAgainst: 'CRA guide RC4022, checked November 2026',
      from: '2024-01-01',
      checkedUntil: '2027-12-31',
      form: CA_GST,
    },
  ],
  'uk-vat': [
    {
      id: 'uk-vat-2021',
      name: '9-box VAT return (from January 2021)',
      checkedAgainst: 'VAT Notices 700/12 and 700/22, checked November 2026',
      from: '2021-01-01',
      checkedUntil: '2027-03-31',
      form: UK_VAT,
    },
  ],
  'sg-gst': [
    {
      id: 'sg-gst-2024',
      name: 'IRAS GST Form F5 (9% rate from January 2024)',
      checkedAgainst: 'IRAS GST F5 filing guide, checked November 2026',
      from: '2024-01-01',
      checkedUntil: '2027-12-31',
      form: SG_GST,
    },
  ],
  'ie-vat': [
    {
      id: 'ie-vat-2025',
      name: 'Revenue VAT3 return',
      checkedAgainst: 'Revenue.ie VAT3 and VIES guidance, checked November 2026',
      from: '2021-01-01',
      checkedUntil: '2027-12-31',
      form: IE_VAT,
    },
  ],
  'za-vat': [
    {
      id: 'za-vat-2018',
      name: 'SARS VAT201 return (15% VAT)',
      checkedAgainst: 'SARS VAT 404 guide, checked November 2026',
      from: '2018-04-01',
      checkedUntil: '2027-12-31',
      form: ZA_VAT,
    },
  ],
  'us-sales-tax': [
    {
      id: 'us-sales-tax-1',
      name: 'US state sales tax return',
      checkedAgainst: 'State sales tax collection totals',
      from: '2000-01-01',
      checkedUntil: '2099-12-31',
      form: US_SALES_TAX,
    },
  ],
  'generic-tax': [
    {
      id: 'generic-tax-1',
      name: 'Generic tax summary',
      checkedAgainst: 'Your configured tax rate and codes',
      from: '2000-01-01',
      checkedUntil: '2099-12-31',
      form: GENERIC_TAX,
    },
  ],
};

/** The rules for a period ending on `periodEnd`, and whether this version of the app has checked them. */
export function rulesFor(kind: ReturnKind, periodEnd: string): { rules: RuleSet; status: RuleStatus } {
  const sets = RETURN_RULES[kind];
  const rules = [...sets].reverse().find((r) => r.from <= periodEnd);
  if (!rules) return { rules: sets[0], status: 'before' };
  return { rules, status: periodEnd > rules.checkedUntil ? 'unchecked' : 'checked' };
}

/** A saved return's own rule set, falling back to the one for its period. */
export function rulesById(kind: ReturnKind, id: string | null | undefined, periodEnd: string): RuleSet {
  return RETURN_RULES[kind].find((r) => r.id === id) ?? rulesFor(kind, periodEnd).rules;
}

/** The newest form of each kind, for places that aren't tied to a period. */
export const RETURN_FORMS: Record<ReturnKind, ReturnForm> = {
  bas: RETURN_RULES.bas[RETURN_RULES.bas.length - 1].form,
  'nz-gst': RETURN_RULES['nz-gst'][RETURN_RULES['nz-gst'].length - 1].form,
  'in-gst': RETURN_RULES['in-gst'][RETURN_RULES['in-gst'].length - 1].form,
  'ca-gst': RETURN_RULES['ca-gst'][RETURN_RULES['ca-gst'].length - 1].form,
  'uk-vat': RETURN_RULES['uk-vat'][RETURN_RULES['uk-vat'].length - 1].form,
  'sg-gst': RETURN_RULES['sg-gst'][RETURN_RULES['sg-gst'].length - 1].form,
  'ie-vat': RETURN_RULES['ie-vat'][RETURN_RULES['ie-vat'].length - 1].form,
  'za-vat': RETURN_RULES['za-vat'][RETURN_RULES['za-vat'].length - 1].form,
  'us-sales-tax': RETURN_RULES['us-sales-tax'][RETURN_RULES['us-sales-tax'].length - 1].form,
  'generic-tax': RETURN_RULES['generic-tax'][RETURN_RULES['generic-tax'].length - 1].form,
};

export function isReturnKind(v: unknown): v is ReturnKind {
  return typeof v === 'string' && v in RETURN_FORMS;
}
