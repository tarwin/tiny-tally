// ATO Taxable Payments Annual Report (TPAR) electronic lodgment flat file
// generator (TPAR.C01, ATO Taxable Payments Annual Report specification v2.0.0:
// fixed-width 996-character records separated by CRLF).
//
// Users upload the generated file directly via ATO Online Services for Business
// (File transfer) without needing SBR software certification.

export interface TparPayer {
  abn: string;
  name: string;
  tradingName?: string;
  address?: string;
  phone?: string;
  email?: string;
  branch?: string;
}

export interface TparPayeeRecord {
  abn: string | null;
  name: string;
  legalName: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  gross: number;
  gst: number;
  withheld: number;
}

const REC_LEN = 996;
const cleanText = (v: string | null | undefined) => (v ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, ' ').trim();
const alpha = (v: string | null | undefined, len: number) => cleanText(v).slice(0, len).padEnd(len, ' ');
const num = (v: string | number | null | undefined, len: number) => String(v ?? '').replace(/\D/g, '').slice(-len).padStart(len, '0');
const dollars = (cents: number) => Math.max(0, Math.round(cents / 100));
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`;

/** Best-effort parse of a free-form AU address into street, suburb, state, postcode. */
function parseAuAddress(raw: string | null | undefined) {
  const lines = (raw ?? '').split(/\r?\n/).map((s) => cleanText(s)).filter(Boolean);
  const full = lines.join(', ');
  const m = /\b(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)\b[\s,]*(\d{4})\b/i.exec(full);
  const state = m ? m[1].toUpperCase() : 'NSW';
  const postcode = m ? m[2] : '0000';
  const street = lines[0] ?? '';
  let suburb = '';
  if (lines.length >= 2) {
    suburb = lines[lines.length - 1].replace(/\b(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)\b[\s,]*\d{4}\b/i, '').replace(/,\s*$/, '').trim();
  }
  return { street, suburb, state, postcode };
}

function padRecord(s: string): string {
  return s.length >= REC_LEN ? s.slice(0, REC_LEN) : s.padEnd(REC_LEN, ' ');
}

/**
 * Generates an ATO TPAR electronic lodgment file (996-byte fixed-width records).
 * Returns the file text and any validation warnings the user should review
 * before uploading to ATO Online Services for Business.
 */
export function buildTparFile(p: {
  year: number;
  from: string;
  to: string;
  createdDate: string;
  payer: TparPayer;
  payees: TparPayeeRecord[];
}): { text: string; warnings: string[] } {
  const warnings: string[] = [];
  const payerAbn = (p.payer.abn ?? '').replace(/\D/g, '');
  if (payerAbn.length !== 11) warnings.push('Payer ABN is missing or not 11 digits (add it in Settings).');
  if (!cleanText(p.payer.name)) warnings.push('Payer legal name is missing.');
  const payerAddr = parseAuAddress(p.payer.address);
  if (!payerAddr.street) warnings.push('Payer address is missing (add it to your default trading name in Settings).');

  const records: string[] = [];

  // 1. Supplier data record 1 (IDENTREGISTER1)
  records.push(padRecord(
    num(REC_LEN, 3) +
    'IDENTREGISTER1' +
    num(payerAbn, 11) +
    'P' + // Run type: Production
    ddmmyyyy(p.to) +
    'P' + // Data type: Taxable payments
    'A' + // Type of report: Original annual
    'M' + // Format: Magnetic/electronic
    'FPAIVV02.0' + // ATO TPAR spec version
    alpha('', 10),
  ));

  // 2. Supplier data record 2 (IDENTREGISTER2)
  records.push(padRecord(
    num(REC_LEN, 3) +
    'IDENTREGISTER2' +
    alpha(p.payer.name, 200) +
    alpha(p.payer.name, 38) +
    alpha(p.payer.phone, 15) +
    alpha('', 15) +
    alpha(`TPAR${p.year}`, 16),
  ));

  // 3. Supplier data record 3 (IDENTREGISTER3)
  records.push(padRecord(
    num(REC_LEN, 3) +
    'IDENTREGISTER3' +
    alpha(payerAddr.street, 38) +
    alpha('', 38) +
    alpha(payerAddr.suburb, 27) +
    alpha(payerAddr.state, 3) +
    num(payerAddr.postcode, 4) +
    alpha('AUSTRALIA', 20) +
    alpha(payerAddr.street, 38) +
    alpha('', 38) +
    alpha(payerAddr.suburb, 27) +
    alpha(payerAddr.state, 3) +
    num(payerAddr.postcode, 4) +
    alpha('AUSTRALIA', 20) +
    alpha(p.payer.email, 76),
  ));

  // 4. Payer Identity data record (IDENTITY)
  records.push(padRecord(
    num(REC_LEN, 3) +
    'IDENTITY' +
    num(payerAbn, 11) +
    num(p.payer.branch ?? '001', 3) +
    num(p.year, 4) +
    alpha(p.payer.name, 200) +
    alpha(p.payer.tradingName ?? p.payer.name, 200) +
    alpha(payerAddr.street, 38) +
    alpha('', 38) +
    alpha(payerAddr.suburb, 27) +
    alpha(payerAddr.state, 3) +
    num(payerAddr.postcode, 4) +
    alpha('AUSTRALIA', 20) +
    alpha(p.payer.name, 38) +
    alpha(p.payer.phone, 15) +
    alpha('', 15) +
    alpha(p.payer.email, 76) +
    'N' + // Nil return indicator
    ddmmyyyy(p.createdDate),
  ));

  // 5. Payee payment records (DPAIVS)
  for (const payee of p.payees) {
    if (payee.gross <= 0) continue;
    const abn = (payee.abn ?? '').replace(/\D/g, '');
    const addr = parseAuAddress(payee.address);
    const displayName = payee.legalName ?? payee.name;
    if (abn.length !== 11 && payee.withheld <= 0) {
      warnings.push(`${displayName}: missing 11-digit ABN (and no tax withheld).`);
    }
    if (!addr.street) warnings.push(`${displayName}: missing address.`);

    records.push(padRecord(
      num(REC_LEN, 3) +
      'DPAIVS' +
      num(abn, 11) +
      alpha(displayName, 200) +
      alpha(payee.name !== displayName ? payee.name : '', 200) +
      alpha(addr.street, 38) +
      alpha('', 38) +
      alpha(addr.suburb, 27) +
      alpha(addr.state, 3) +
      num(addr.postcode, 4) +
      alpha('AUSTRALIA', 20) +
      alpha(payee.phone, 15) +
      alpha('', 6) + // BSB
      alpha('', 9) + // Account number
      num(dollars(payee.gross), 11) +
      num(dollars(payee.gst), 11) +
      num(dollars(payee.withheld), 11) +
      'P' + // Payment type: Paid
      'N' + // Statement by supplier
      'O' + // Amendment indicator: Original
      alpha(payee.email, 76),
    ));
  }

  // 6. File Total data record (FILE-TOTAL)
  const totalCount = records.length + 1;
  records.push(padRecord(
    num(REC_LEN, 3) +
    'FILE-TOTAL' +
    num(totalCount, 8),
  ));

  return { text: records.join('\r\n') + '\r\n', warnings };
}
