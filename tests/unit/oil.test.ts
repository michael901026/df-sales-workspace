import { describe, expect, it } from 'vitest';
import { classify } from '../../src/logic/oil';
import type { Row } from '../../src/logic/types';

function row(overrides: Partial<Row>): Row {
  return {
    id: 'id', round: 'DF12', region: 'AMEA', year: 2027, sheet: 'x', srcRow: 1, nativeUom: 'tons',
    pic: 'A', priority: '5-Forecast', zone: '', dest: '', factory: '', custCode: 'C', buyer: '', shipToCode: '', shipTo: '',
    material: 'ABCDE12345FGH12345', desc: '', nw: null, pack: null, bu: 'AMBIENT', species: 'N/A', style: 'N/A', pkg: 'N/A',
    oilDigit: '', oilType: '', oilSource: '', origin: 'file', status: 'active', masterStatus: 'verified',
    pendingPic: null, verifySap: false, qty: new Array(12).fill(0), base: null, baseNative: null,
    ...overrides,
  };
}

describe('oil classification', () => {
  it('Loins rows are always N/A (Loins)', () => {
    const rows = [row({ region: 'LOINS' })];
    classify(rows, null);
    expect(rows[0].oilType).toBe('N/A (Loins)');
    expect(rows[0].oilSource).toBe('n/a');
  });

  it('official map wins over learned codes and description keywords', () => {
    const learnedSource = row({ material: 'AAAAASOY0098765432', oilType: 'Learned Oil', oilSource: 'file' });
    const target = row({ material: 'BBBBBSOY0098765432', desc: 'SOYBEAN OIL BLEND' });
    const official = new Map([['AB:SOY', 'Official Soy Oil']]);
    classify([learnedSource, target], official);
    expect(target.oilType).toBe('Official Soy Oil');
    expect(target.oilSource).toBe('official map');
  });

  it('the same digit means different oils in different business groups', () => {
    // AB group (2nd char A/B) vs CD group (2nd char C/D): same 3-char digit, different meaning.
    const abRow = row({ id: 'ab', material: 'AAAAASOY0098765432' }); // group AB
    const cdRow = row({ id: 'cd', material: 'ACAAASOY0098765432' }); // group CD
    const official = new Map([
      ['AB:SOY', 'Soybean Oil (AB table)'],
      ['CD:SOY', 'Salad Cream Cheese (CD table)'],
    ]);
    classify([abRow, cdRow], official);
    expect(abRow.oilType).toBe('Soybean Oil (AB table)');
    expect(cdRow.oilType).toBe('Salad Cream Cheese (CD table)');
  });

  it('falls back to learned digit, then description keyword, then N/A', () => {
    const learnedSource = row({ material: 'AAAAASOY0098765432', oilType: 'Learned Oil', oilSource: 'file' });
    const learnedTarget = row({ id: 'id2', material: 'BBBBBSOY0098765432' });
    classify([learnedSource, learnedTarget], null);
    expect(learnedTarget.oilType).toBe('Learned Oil');
    expect(learnedTarget.oilSource).toBe('code map');

    const kwOnly = row({ id: 'id3', material: 'ZZZZZQQQ0098765432', desc: 'PACKED IN OLIVE OIL' });
    classify([kwOnly], null);
    expect(kwOnly.oilType).toBe('Olive Oil');
    expect(kwOnly.oilSource).toBe('description');

    const none = row({ id: 'id4', material: 'ZZZZZQQQ0098765432', desc: 'NOTHING MATCHES' });
    classify([none], null);
    expect(none.oilType).toBe('N/A');
    expect(none.oilSource).toBe('none');
  });

  it('file-provided oil type is never overwritten', () => {
    const rows = [row({ oilType: 'From File', oilSource: 'file' })];
    classify(rows, new Map([['DE1', 'Something Else']]));
    expect(rows[0].oilType).toBe('From File');
  });
});
