// South Africa VAT (SARS) helpers and validators.

/** SARS VAT registration number: 10 digits starting with 4. */
export function zaVatError(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/[\s-]/g, '');
  if (!digits) return null;
  if (!/^4\d{9}$/.test(digits)) return 'A South African VAT number is 10 digits starting with 4, like 4123456789.';
  return null;
}
