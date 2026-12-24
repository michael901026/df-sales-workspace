/**
 * Acceptance totals from CLAUDE.md / spec PART F, computed from the real DF12
 * workbooks in local-samples/ (git-ignored). Skipped automatically when that
 * folder is absent (e.g. in CI).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { config } from '../../src/logic/config';
import { parseWorkbook } from '../../src/logic/parser';
import type { Row } from '../../src/logic/types';

const SAMPLES = path.resolve(__dirname, '../../local-samples');
// The expected totals are real business figures, so they stay in local-samples/ too.
const TOTALS = path.join(SAMPLES, 'expected-totals.json');
const has = (f: string) => existsSync(TOTALS) && existsSync(path.join(SAMPLES, f));
const expected: Record<string, { tons: number; cartons?: number }> = existsSync(TOTALS) ? JSON.parse(readFileSync(TOTALS, 'utf8')) : {};

// "Last Round" rows are the previous round's data, kept for reference/comparison;
// the spec's acceptance totals are for the current round only.
const current = (rows: Row[]) => rows.filter((r) => r.priority !== config.rules.lastRoundLabel);
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const totalTons = (rows: Row[]) => round3(current(rows).reduce((a, r) => a + r.qty.reduce((x, y) => x + y, 0), 0));
const totalNativeCartons = (rows: Row[]) =>
  current(rows).reduce((a, r) => a + (r.baseNative ? r.baseNative.reduce((x, y) => x + (y || 0), 0) : 0), 0);

function datasetFor(fileName: string, year: number) {
  const wb = XLSX.readFile(path.join(SAMPLES, fileName));
  const { datasets, warnings } = parseWorkbook(wb, fileName);
  const ds = datasets.find((d) => d.year === year);
  if (!ds) throw new Error(`No ${year} sheet parsed from ${fileName}`);
  return { ds, warnings };
}

describe.skipIf(!has('DF12_Complete_AMEA_1123_new.xlsx'))('DF12 AMEA 2027', () => {
  it('matches the acceptance total', () => {
    const { ds } = datasetFor('DF12_Complete_AMEA_1123_new.xlsx', 2027);
    expect(totalTons(ds.rows)).toBeCloseTo(expected.AMEA.tons, 2);
  });
});

describe.skipIf(!has('DF12_Complete_AMER_1123.xlsx'))('DF12 AMER 2027', () => {
  it('matches the acceptance total, carton count, and #REF! warning count', () => {
    const { ds, warnings } = datasetFor('DF12_Complete_AMER_1123.xlsx', 2027);
    expect(totalTons(ds.rows)).toBeCloseTo(expected.AMER.tons, 2);
    expect(Math.round(totalNativeCartons(ds.rows))).toBe(expected.AMER.cartons);
    const refWarning = warnings.find((w) => w.includes('#REF!'));
    expect(refWarning).toBeDefined();
    const n = Number(refWarning?.match(/(\d+) tons cell/)?.[1]);
    expect(n).toBe(8);
  });
});

describe.skipIf(!has('DF12_Complete_EUROPE_1123.xlsx'))('DF12 EUROPE 2027', () => {
  it('matches the acceptance total', () => {
    const { ds } = datasetFor('DF12_Complete_EUROPE_1123.xlsx', 2027);
    expect(totalTons(ds.rows)).toBeCloseTo(expected.EUROPE.tons, 2);
  });
});

describe.skipIf(!has('DF12_Loins_1126.xlsx'))('Loins 2027', () => {
  it('matches the acceptance total', () => {
    const { ds } = datasetFor('DF12_Loins_1126.xlsx', 2027);
    expect(totalTons(ds.rows)).toBeCloseTo(expected.LOINS.tons, 2);
  });
});
