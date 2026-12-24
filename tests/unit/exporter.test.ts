import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { guardFormulaInjection, exportDf } from '../../src/logic/exporter';
import { createStore } from '../../src/logic/store';
import type { Row } from '../../src/logic/types';

describe('formula-injection guard', () => {
  it('quotes leading = + - @ tab/CR, leaves everything else alone', () => {
    expect(guardFormulaInjection('=cmd|calc')).toBe("'=cmd|calc");
    expect(guardFormulaInjection('+1')).toBe("'+1");
    expect(guardFormulaInjection('-1')).toBe("'-1");
    expect(guardFormulaInjection('@SUM')).toBe("'@SUM");
    expect(guardFormulaInjection('Normal text')).toBe('Normal text');
    expect(guardFormulaInjection(42)).toBe(42);
    expect(guardFormulaInjection(null)).toBe(null);
  });

  it('is applied when exporting rows with attacker-controlled text fields', () => {
    const store = createStore();
    const row: Row = {
      id: 'r1', round: 'DF12', region: 'AMEA', year: 2027, sheet: 'x', srcRow: 1, nativeUom: 'tons',
      pic: 'Alice', priority: '5-Forecast', zone: '', dest: '', factory: '', custCode: '=HYPERLINK("http://evil")',
      buyer: '', shipToCode: '', shipTo: '', material: 'M1', desc: '', nw: null, pack: null, bu: 'AMBIENT',
      species: 'N/A', style: 'N/A', pkg: 'N/A', oilDigit: '', oilType: '', oilSource: '', origin: 'file',
      status: 'active', masterStatus: 'verified', pendingPic: null, verifySap: false,
      qty: new Array(12).fill(1), base: new Array(12).fill(1), baseNative: null,
    };
    const wb = exportDf(store, [row]);
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1 }) as unknown[][];
    const custCodeCol = (aoa[0] as string[]).indexOf('Customer Code');
    expect(aoa[1][custCodeCol]).toBe('\'=HYPERLINK("http://evil")');
  });
});
