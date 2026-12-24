/**
 * Unit-of-measure conversion. Quantities are always STORED in metric tons;
 * cartons and cans are derived for display/entry.
 *   tons = cartons × NW(g) × pack ÷ 1,000,000
 *   cans = cartons × pack
 * Ported from reference/v2-source/js/units.js.
 */
import type { Row, Uom } from './types';

export const UOMS: Uom[] = ['tons', 'cartons', 'cans'];
export const LABEL: Record<Uom, string> = { tons: 'Tons (NWT)', cartons: 'Cartons', cans: 'Cans' };
export const DP: Record<Uom, number> = { tons: 2, cartons: 0, cans: 0 };

type ConvertibleRow = Pick<Row, 'nw' | 'pack'>;

export function canConvert(row: ConvertibleRow | null | undefined): boolean {
  return !!(row && row.nw != null && row.nw > 0 && row.pack != null && row.pack > 0);
}

export function fromTons(tons: number | null | undefined, uom: Uom, row: ConvertibleRow | null | undefined): number | null {
  if (tons == null) return null;
  if (uom === 'tons') return tons;
  if (!canConvert(row)) return null;
  const cartons = (tons * 1e6) / (row!.nw! * row!.pack!);
  return uom === 'cartons' ? cartons : cartons * row!.pack!;
}

export function toTons(value: number | null | undefined, uom: Uom, row: ConvertibleRow | null | undefined): number | null {
  if (value == null) return null;
  if (uom === 'tons') return value;
  if (!canConvert(row)) return null;
  const cartons = uom === 'cartons' ? value : value / row!.pack!;
  return (cartons * row!.nw! * row!.pack!) / 1e6;
}

/** True when a cans entry does not make whole cartons (e.g. 100 cans with pack 24). */
export function isPartialCarton(tons: number | null | undefined, row: ConvertibleRow | null | undefined): boolean {
  const c = fromTons(tons, 'cartons', row);
  return c != null && Math.abs(c - Math.round(c)) > 1e-6;
}

/** Round for storage to avoid floating-point noise (tons to 6 dp = grams). */
export function cleanTons(t: number | null | undefined): number | null {
  return t == null ? null : Math.round(t * 1e6) / 1e6;
}
