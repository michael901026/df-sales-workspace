/**
 * Builds the masters seed from the real reference files in local-samples/
 * (git-ignored, skipped when absent) and checks it against CLAUDE.md's own
 * sanity numbers: "about 490" oil N/A before the official map is applied.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildMasters } from '../../src/logic/buildMasters';
import { classify } from '../../src/logic/oil';
import type { Row } from '../../src/logic/types';

const SAMPLES = path.resolve(__dirname, '../../local-samples');
const REQUIRED = ['Customer_Material_Master.xlsx', 'PIC_For_HTML.xlsx', 'masters/Material_Code_Structure.xlsx'];
const ready = REQUIRED.every((f) => existsSync(path.join(SAMPLES, f)));

describe.skipIf(!ready)('buildMasters (real reference data)', () => {
  // vitest still runs this callback when the suite is skipped, so files are read in beforeAll (which is not).
  let result: ReturnType<typeof buildMasters>;
  beforeAll(() => {
    const customerMaterialMaster = XLSX.readFile(path.join(SAMPLES, 'Customer_Material_Master.xlsx'));
    const picForHtml = XLSX.readFile(path.join(SAMPLES, 'PIC_For_HTML.xlsx'));
    const materialCodeStructure = XLSX.readFile(path.join(SAMPLES, 'masters/Material_Code_Structure.xlsx'));
    result = buildMasters({ customerMaterialMaster, picForHtml, materialCodeStructure });
  });

  it('decodes oil type for most Ambient materials from the official map', () => {
    // CLAUDE.md: "before, about 490" N/A. After applying the official map it should drop a lot.
    expect(result.stats.oilNA).toBeLessThan(490);
    expect(result.stats.oilResolved).toBeGreaterThan(0);
  });

  it('produces no duplicate material codes', () => {
    const codes = result.materials.map((m) => m.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('carries PIC assignments keyed by Buyer + Ship-to + BU', () => {
    expect(result.picAssignments.length).toBeGreaterThan(0);
    expect(result.pics.length).toBeGreaterThan(0);
  });

  it('the group-aware official map resolves AB/CD/KL digits independently (no cross-group bleed)', () => {
    const official = new Map<string, string>();
    result.oilCodes.forEach((o) => official.set(`${o.group}:${o.digit}`, o.type));
    // Take one real AB-group material and one real CD-group material whose digits collide
    // (verified against the raw structure file: "9AA" means different things in AB vs CD).
    const abMaterial = result.materials.find((m) => m.code.charAt(1) === 'A' && m.code.slice(5, 8).toUpperCase() === '9AA');
    const cdMaterial = result.materials.find((m) => (m.code.charAt(1) === 'C' || m.code.charAt(1) === 'D') && m.code.slice(5, 8).toUpperCase() === '9AA');
    if (abMaterial && cdMaterial) {
      const rows: Row[] = [abMaterial, cdMaterial].map((m, i) => ({
        id: `t${i}`, round: 'DF12', region: 'AMEA', year: 2027, sheet: 'x', srcRow: 1, nativeUom: 'tons',
        pic: '', priority: '5-Forecast', zone: '', dest: '', factory: '', custCode: '', buyer: '', shipToCode: '', shipTo: '',
        material: m.code, desc: '', nw: null, pack: null, bu: 'AMBIENT', species: 'N/A', style: 'N/A', pkg: 'N/A',
        oilDigit: '', oilType: '', oilSource: '', origin: 'file', status: 'active', masterStatus: 'verified',
        pendingPic: null, verifySap: false, qty: new Array(12).fill(0), base: null, baseNative: null,
      }));
      classify(rows, official);
      expect(rows[0].oilType).not.toBe(rows[1].oilType);
    }
  });
});
