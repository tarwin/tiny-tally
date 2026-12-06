// IRS IRIS Taxpayer Portal CSV builder for Form 1099-NEC (4.5.2).
// Produces rows aligned to the IRS IRIS 1099-NEC CSV upload columns, along with
// TIN format checks (distinguishing EIN vs SSN formatting) and payer checks.
import type { Cell } from './csv';

export interface Iris1099Payer {
  name: string;
  tin: string;
  address?: string | null;
  phone?: string | null;
}

export interface Iris1099Payee {
  name: string;
  legalName: string | null;
  tin: string | null;
  address: string | null;
  state: string | null;
  email: string | null;
  paid: number;
  needsForm: boolean;
}

/** Infers EIN vs SSN from formatting (XX-XXXXXXX vs XXX-XX-XXXX); empty if ambiguous. */
export function inferTinType(tin: string | null | undefined): 'EIN' | 'SSN' | '' {
  const v = (tin ?? '').trim();
  if (/^\d{2}-\d{7}$/.test(v)) return 'EIN';
  if (/^\d{3}-\d{2}-\d{4}$/.test(v)) return 'SSN';
  return '';
}

const cleanDigits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '');
const cleanLine = (v: string | null | undefined) => (v ?? '').replace(/\r?\n/g, ', ').trim();

/**
 * Builds IRS IRIS-ready CSV rows for every payee who needs a 1099-NEC, plus any
 * warnings the user should fix before uploading to the IRS IRIS portal.
 */
export function buildIris1099Csv(p: {
  year: number;
  payer: Iris1099Payer;
  payees: Iris1099Payee[];
  money: (cents: number) => string;
}): { rows: Cell[][]; warnings: string[] } {
  const warnings: string[] = [];
  if (cleanDigits(p.payer.tin).length !== 9) warnings.push('Payer TIN (EIN or SSN) must be 9 digits (Settings).');
  if (!cleanLine(p.payer.address)) warnings.push('Payer address is missing (add it to your trading name in Settings).');
  if (!cleanLine(p.payer.phone)) warnings.push('Payer phone number is missing (add it to your trading name in Settings).');

  const needing = p.payees.filter((x) => x.needsForm);
  const rows: Cell[][] = [[
    'Tax Year',
    'Form Type',
    'Payer TIN Type',
    'Payer TIN',
    'Payer Name',
    'Payer Address',
    'Payer Phone',
    'Recipient TIN Type',
    'Recipient TIN',
    'Recipient Name',
    'Recipient Business Name',
    'Recipient Address',
    'Recipient State',
    'Recipient Email',
    'Box 1 Nonemployee Compensation',
  ]];

  const payerTinType = inferTinType(p.payer.tin) || 'EIN';
  const payerTinDigits = cleanDigits(p.payer.tin);

  for (const r of needing) {
    const label = r.legalName ?? r.name;
    const digits = cleanDigits(r.tin);
    const tinType = inferTinType(r.tin);
    if (digits.length !== 9) warnings.push(`${label}: TIN must be 9 digits.`);
    else if (!tinType) warnings.push(`${label}: format TIN with dashes (12-3456789 for EIN or 123-45-6789 for SSN) so IRIS knows the TIN type.`);
    if (!cleanLine(r.address)) warnings.push(`${label}: address is missing.`);

    rows.push([
      String(p.year),
      '1099-NEC',
      payerTinType,
      payerTinDigits,
      p.payer.name,
      cleanLine(p.payer.address),
      cleanLine(p.payer.phone),
      tinType || 'SSN',
      digits,
      label,
      r.legalName && r.legalName !== r.name ? r.name : '',
      cleanLine(r.address),
      r.state ?? '',
      r.email ?? '',
      p.money(r.paid),
    ]);
  }

  return { rows, warnings };
}
