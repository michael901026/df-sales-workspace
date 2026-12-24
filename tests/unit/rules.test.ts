import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../src/logic/config';
import { canEditQty, isMonthLocked } from '../../src/logic/rules';
import type { Row, User } from '../../src/logic/types';

const admin: User = { name: 'Admin', role: 'admin' };
const sales: User = { name: 'Alice', role: 'sales' };

function makeRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'r1', round: 'DF12', region: 'AMEA', year: 2027, sheet: 'DF12_2027', srcRow: 10, nativeUom: 'cartons',
    pic: 'Alice', priority: '5-Forecast', zone: '', dest: '', factory: '', custCode: 'C1', buyer: '', shipToCode: '', shipTo: '',
    material: 'M1', desc: '', nw: 100, pack: 24, bu: 'AMBIENT', species: 'N/A', style: 'N/A', pkg: 'N/A',
    oilDigit: '', oilType: '', oilSource: '', origin: 'file', status: 'active', masterStatus: 'verified',
    pendingPic: null, verifySap: false, qty: new Array(12).fill(0), base: new Array(12).fill(0), baseNative: null,
    ...overrides,
  };
}

describe('locked months', () => {
  beforeEach(() => {
    config.rules.lockThrough = '2027-06'; // locks Jan-Jun 2027
  });
  afterEach(() => {
    config.rules.lockThrough = null;
  });

  it('locks the current month and earlier', () => {
    expect(isMonthLocked(2027, 0)).toBe(true); // Jan
    expect(isMonthLocked(2027, 5)).toBe(true); // Jun
    expect(isMonthLocked(2027, 6)).toBe(false); // Jul
    expect(isMonthLocked(2026, 11)).toBe(true); // any earlier year
    expect(isMonthLocked(2028, 0)).toBe(false); // any later year
  });

  it('blocks edits to locked months even for admin', () => {
    const row = makeRow();
    expect(canEditQty(admin, row, 0).ok).toBe(false);
    expect(canEditQty(admin, row, 6).ok).toBe(true);
  });
});

describe('row ownership', () => {
  it('sales can edit only their own rows', () => {
    const own = makeRow({ pic: 'Alice' });
    const other = makeRow({ pic: 'Bob' });
    expect(canEditQty(sales, own, 11).ok).toBe(true);
    expect(canEditQty(sales, other, 11).ok).toBe(false);
  });

  it('SAP-sourced priorities are read-only for everyone', () => {
    const row = makeRow({ priority: '1-SO' });
    expect(canEditQty(admin, row, 11).ok).toBe(false);
    expect(canEditQty(sales, row, 11).ok).toBe(false);
  });

  it('Last Round rows are never editable', () => {
    const row = makeRow({ priority: config.rules.lastRoundLabel });
    expect(canEditQty(admin, row, 11).ok).toBe(false);
  });

  it('rejected rows are never editable', () => {
    const row = makeRow({ status: 'rejected' });
    expect(canEditQty(admin, row, 11).ok).toBe(false);
  });
});
