// HMRC Making Tax Digital (MTD) VAT bridging export (4.1.1).
// Formats the 9 VAT return boxes per HMRC VAT Notice 700/12:
// - Boxes 1 to 5: exact pounds and pence (2 decimals).
// - Boxes 6 to 9: whole pounds rounded down (cents dropped).
// Compatible with popular HMRC-recognised bridging tools (VitalTax, 123 Sheets, EasyMTD).
import type { Cell } from './csv';
import type { ReturnRow } from './taxReturns';

const WHOLE_POUND_BOXES = new Set(['6', '7', '8', '9']);

export function formatMtdVatAmount(code: string, pence: number): string {
  if (WHOLE_POUND_BOXES.has(code)) {
    return String(Math.trunc(pence / 100));
  }
  return (pence / 100).toFixed(2);
}

/** Builds MTD bridging CSV rows ready to map into HMRC-recognised bridging spreadsheets. */
export function buildMtdVatBridgeCsv(p: {
  vatNumber: string;
  periodStart: string;
  periodEnd: string;
  rows: ReturnRow[];
}): Cell[][] {
  return [
    ['VAT Registration Number', p.vatNumber.replace(/\s+/g, '')],
    ['Period Start', p.periodStart],
    ['Period End', p.periodEnd],
    ['', ''],
    ['Box', 'Description', 'Amount (GBP)'],
    ...p.rows
      .filter((r) => !r.info)
      .map((r): Cell[] => [r.code, r.label, formatMtdVatAmount(r.code, r.value)]),
  ];
}
