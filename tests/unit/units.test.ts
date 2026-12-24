import { describe, expect, it } from 'vitest';
import { cleanTons, fromTons, toTons } from '../../src/logic/units';

const row = { nw: 185, pack: 24 }; // grams per can, cans per carton

describe('unit round-trips', () => {
  it('tons -> cartons -> tons', () => {
    const tons = 10;
    const cartons = fromTons(tons, 'cartons', row)!;
    const back = toTons(cartons, 'cartons', row)!;
    expect(back).toBeCloseTo(tons, 9);
  });

  it('tons -> cans -> tons', () => {
    const tons = 10;
    const cans = fromTons(tons, 'cans', row)!;
    const back = toTons(cans, 'cans', row)!;
    expect(back).toBeCloseTo(tons, 9);
  });

  it('cartons -> cans is cartons * pack', () => {
    const cartons = 100;
    const cans = cartons * row.pack;
    const tons = toTons(cartons, 'cartons', row)!;
    expect(fromTons(tons, 'cans', row)).toBeCloseTo(cans, 6);
  });

  it('rows without NW/pack are tons-only', () => {
    const bare = { nw: null, pack: null };
    expect(fromTons(10, 'cartons', bare)).toBeNull();
    expect(toTons(10, 'cartons', bare)).toBeNull();
    expect(fromTons(10, 'tons', bare)).toBe(10);
  });

  it('cleanTons rounds to 6dp to kill float noise', () => {
    expect(cleanTons(0.1 + 0.2)).toBe(0.3);
  });
});
