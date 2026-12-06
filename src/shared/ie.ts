// Ireland VAT (Revenue) rates and validators.
import { euVatError } from './vat';

/** Irish VAT rates, in parts per million (Revenue.ie). */
export const IE_VAT_RATES: { ppm: number; label: string }[] = [
  { ppm: 230_000, label: '23% standard' },
  { ppm: 135_000, label: '13.5% reduced' },
  { ppm: 90_000, label: '9% second reduced' },
  { ppm: 48_000, label: '4.8% livestock' },
];

/** Validates an Irish VAT number (IE + 7 digits + 1-2 letters, or IE + digit + letter/+/* + 5 digits + letter). */
export function ieVatError(raw: string | null | undefined): string | null {
  return euVatError(raw, 'IE');
}
