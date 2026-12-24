import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../src/logic/store';
import type { Row } from '../../src/logic/types';
import { config } from '../../src/logic/config';

function baseRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'file1', round: 'DF12', region: 'AMEA', year: 2027, sheet: 'DF12_2027', srcRow: 1, nativeUom: 'cartons',
    pic: 'Alice', priority: '5-Forecast', zone: 'Z1', dest: 'D1', factory: 'F1', custCode: 'CUST-A', buyer: 'B1',
    shipToCode: 'S1', shipTo: 'Ship A', material: 'MAT-1', desc: 'desc', nw: 100, pack: 24, bu: 'AMBIENT',
    species: 'N/A', style: 'N/A', pkg: 'N/A', oilDigit: '', oilType: '', oilSource: '', origin: 'file',
    status: 'active', masterStatus: 'verified', pendingPic: null, verifySap: false,
    qty: new Array(12).fill(0), base: new Array(12).fill(0), baseNative: new Array(12).fill(0),
    ...overrides,
  };
}

describe('store', () => {
  beforeEach(() => {
    config.rules.lockThrough = '2000-01'; // nothing in 2027 is locked for these tests
  });

  it('loadDatasets requires an admin', () => {
    const store = createStore();
    store.setUser({ name: 'Alice', role: 'sales' });
    expect(() => store.loadDatasets([{ region: 'AMEA', round: 'DF12', year: 2027, sheetName: 'x', nativeUom: 'cartons', fileName: 'x', rows: [] }], [])).toThrow();
  });

  it('temp-code sequence and remap', () => {
    const store = createStore();
    expect(store.nextTempCode()).toBe('NEW-0001');
    expect(store.nextTempCode()).toBe('NEW-0002');

    const { created } = store.addRows([
      { region: 'AMEA', year: 2027, pic: 'Alice', priority: '5-Forecast', custCode: 'CUST-A', material: 'NEW-0003', qty: new Array(12).fill(1) },
    ]);
    expect(created).toBe(1);

    store.mapTempCode('NEW-0003', 'MAT-REAL');
    const row = [...store.state.index.values()].find((r) => r.material === 'MAT-REAL');
    expect(row).toBeDefined();
    expect(row!.masterStatus).toBe('unverified'); // not in master yet, so stays unverified
  });

  it('duplicate key is region+year+customer+shipTo+factory+material+priority', () => {
    const store = createStore();
    store.loadDatasets(
      [{ region: 'AMEA', round: 'DF12', year: 2027, sheetName: 'x', nativeUom: 'cartons', fileName: 'x', rows: [baseRow()] }],
      []
    );
    const dup = store.findDuplicate({ region: 'AMEA', year: 2027, custCode: 'CUST-A', shipToCode: 'S1', factory: 'F1', material: 'MAT-1', priority: '5-Forecast' });
    expect(dup).toBeDefined();
    const notDup = store.findDuplicate({ region: 'AMEA', year: 2027, custCode: 'CUST-A', shipToCode: 'S1', factory: 'F1', material: 'MAT-1', priority: '4-Customer Forecast' });
    expect(notDup).toBeUndefined();
  });

  it('sales is blocked from editing others rows via setQty', () => {
    const store = createStore();
    store.loadDatasets(
      [{ region: 'AMEA', round: 'DF12', year: 2027, sheetName: 'x', nativeUom: 'cartons', fileName: 'x', rows: [baseRow({ id: 'r1', pic: 'Alice' })] }],
      []
    );
    store.setUser({ name: 'Bob', role: 'sales' });
    const { applied, rejected } = store.setQty([{ id: 'r1', m: 11, tons: 5 }]);
    expect(applied).toBe(0);
    expect(rejected[0].reason).toMatch(/Only Alice or an admin/);
  });

  it('PIC reassignment by sales is pending until admin approves', () => {
    const store = createStore();
    store.loadDatasets(
      [{ region: 'AMEA', round: 'DF12', year: 2027, sheetName: 'x', nativeUom: 'cartons', fileName: 'x', rows: [baseRow({ id: 'r1', pic: 'Alice' })] }],
      []
    );
    store.setUser({ name: 'Alice', role: 'sales' });
    const { pending } = store.reassignPic(['r1'], 'Bob', { reason: 'wrong PIC' });
    expect(pending).toBe(true);
    expect(store.byId('r1')!.pic).toBe('Alice'); // not applied yet
    expect(store.byId('r1')!.pendingPic?.to).toBe('Bob');

    store.setUser({ name: 'Admin', role: 'admin' });
    store.review('pic', ['r1'], 'approve');
    expect(store.byId('r1')!.pic).toBe('Bob');
    expect(store.byId('r1')!.pendingPic).toBeNull();
  });

  it('undo restores the previous row state', () => {
    const store = createStore();
    store.loadDatasets(
      [{ region: 'AMEA', round: 'DF12', year: 2027, sheetName: 'x', nativeUom: 'cartons', fileName: 'x', rows: [baseRow({ id: 'r1' })] }],
      []
    );
    store.setQty([{ id: 'r1', m: 0, tons: 10 }]);
    expect(store.byId('r1')!.qty[0]).toBe(10);
    store.undo();
    expect(store.byId('r1')!.qty[0]).toBe(0);
  });
});
