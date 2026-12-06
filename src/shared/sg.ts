// Singapore GST (IRAS) helpers and validators.

/**
 * Validates a Singapore UEN (8-10 chars, e.g. 53123456X, 201912345A, T19LL1234A)
 * or IRAS GST Registration Number (e.g. M2-1234567-8, M9-1234567-8).
 */
export function sgUenError(raw: string | null | undefined): string | null {
  const v = (raw ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (!v) return null;
  if (/^M[29]\d{7}[0-9A-Z]$/.test(v)) return null;
  if (/^\d{8}[A-Z]$/.test(v)) return null; // Business (ROB)
  if (/^\d{9}[A-Z]$/.test(v)) return null; // Local company (ROC)
  if (/^[TSR]\d{2}[A-Z]{2}\d{4}[A-Z]$/.test(v)) return null; // LLP / other UEN
  return 'Enter a Singapore UEN (e.g. 53123456X or 201912345A) or GST Reg No (e.g. M2-1234567-8).';
}
