// Document numbering templates: optional financial/calendar year tokens and
// annual sequence formatting, shared by backend/invoices.ts and Settings.vue.
import { incomeYearOf } from './incomeYear';

const YEAR_TOKEN = /\{(YYYY|YY|FY|FY4)\}/;

/** True when a prefix template varies by calendar or financial year. */
export const hasYearToken = (template: string) => YEAR_TOKEN.test(template);

/**
 * Replaces date tokens in a document prefix for `date` ('YYYY-MM-DD'):
 * - {YYYY}: 4-digit calendar year (e.g. '2026')
 * - {YY}:   2-digit calendar year (e.g. '26')
 * - {FY}:   financial year: '2026' when FY starts 01-01, else '25-26'
 * - {FY4}:  4-digit ending year of the financial year (e.g. '2026')
 */
export function resolvePrefix(template: string, date: string, fiscalYearStart: string): string {
  if (!YEAR_TOKEN.test(template)) return template;
  const calYear = date.slice(0, 4);
  const fyEnd = incomeYearOf(date, fiscalYearStart);
  const fyShort = fiscalYearStart === '01-01'
    ? String(fyEnd)
    : `${String(fyEnd - 1).slice(-2)}-${String(fyEnd).slice(-2)}`;
  return template
    .replace(/\{YYYY\}/g, calYear)
    .replace(/\{YY\}/g, calYear.slice(-2))
    .replace(/\{FY4\}/g, String(fyEnd))
    .replace(/\{FY\}/g, fyShort);
}

/** Formats a document number for `date` with 4-digit zero-padded sequence. */
export function formatDocNumber(prefixTemplate: string, n: number, date: string, fiscalYearStart: string): string {
  return resolvePrefix(prefixTemplate, date, fiscalYearStart) + String(n).padStart(4, '0');
}
