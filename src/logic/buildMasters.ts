/**
 * Builds the consolidated masters seed (DF_Masters.xlsx) from the raw reference
 * files, per CLAUDE.md Phase 3:
 *  - Customer_Material_Master.xlsx (Ambient + Loins sheets): the material list,
 *    with NW/pack/packaging already on it for Ambient, and species/style/PIC
 *    already on it for Loins.
 *  - Material_Code_Structure.xlsx: the official decode of the 18-character
 *    material code — species/source (Code3-4), style (Code5), oil/medium
 *    (Code6-8), can size with NW/DW (Code9-11) — split by business group
 *    (AB / CD / KL, chosen by the code's 2nd character).
 *  - PIC_For_HTML.xlsx: default Sales PIC by Buyer + Ship-to + BU.
 *
 * This is independent of the live app's Store: it produces the seed file an
 * admin imports once (and re-imports after master updates), not something
 * derived from an uploaded DF round.
 */
import * as XLSX from 'xlsx';
import { groupOf } from './oil';
import type { Material } from './types';

type Sheet = Record<string, unknown>;

function sheetRows(wb: XLSX.WorkBook, name: string): Sheet[] {
  if (!wb.Sheets[name]) return [];
  return XLSX.utils.sheet_to_json<Sheet>(wb.Sheets[name], { defval: null });
}

function findKey(row: Sheet, prefix: string): string | undefined {
  return Object.keys(row).find((k) => k.toUpperCase().startsWith(prefix.toUpperCase()));
}

function str(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

/** code -> description lookup from a Code3-4/Code5/Code8 style sheet. */
function buildLookup(wb: XLSX.WorkBook, sheetName: string, codePrefix: string, descPrefix: string): Map<string, string> {
  const rows = sheetRows(wb, sheetName);
  const map = new Map<string, string>();
  if (!rows.length) return map;
  const codeKey = findKey(rows[0], codePrefix);
  const descKey = findKey(rows[0], descPrefix);
  if (!codeKey) return map;
  for (const r of rows) {
    const c = r[codeKey];
    if (c == null || c === '') continue;
    map.set(str(c).toUpperCase(), descKey ? str(r[descKey]) : '');
  }
  return map;
}

export interface CanSizeEntry {
  desc: string;
  nw: number | null;
}

/** code -> {desc, nw} lookup from a Code9-11 (can size) sheet. */
function buildCanSizeLookup(wb: XLSX.WorkBook, sheetName: string): Map<string, CanSizeEntry> {
  const rows = sheetRows(wb, sheetName);
  const map = new Map<string, CanSizeEntry>();
  if (!rows.length) return map;
  const codeKey = findKey(rows[0], 'Code9-11');
  const descKey = findKey(rows[0], 'Description9-11');
  const nwKey = findKey(rows[0], 'N/W');
  if (!codeKey) return map;
  for (const r of rows) {
    const c = r[codeKey];
    if (c == null || c === '') continue;
    const nwVal = nwKey ? r[nwKey] : null;
    map.set(str(c).toUpperCase(), { desc: descKey ? str(r[descKey]) : '', nw: typeof nwVal === 'number' ? nwVal : null });
  }
  return map;
}

export interface OilCodeEntry {
  group: 'AB' | 'CD' | 'KL';
  digit: string;
  type: string;
}

export interface PicAssignment {
  buyer: string;
  shipTo: string;
  bu: string;
  pic: string;
}

export interface BuildMastersResult {
  materials: Material[];
  oilCodes: OilCodeEntry[];
  picAssignments: PicAssignment[];
  pics: string[];
  stats: { totalMaterials: number; oilResolved: number; oilNA: number };
}

export interface MastersSourceWorkbooks {
  customerMaterialMaster: XLSX.WorkBook;
  picForHtml: XLSX.WorkBook;
  materialCodeStructure: XLSX.WorkBook;
}

export function buildMasters({ customerMaterialMaster, picForHtml, materialCodeStructure: mcs }: MastersSourceWorkbooks): BuildMastersResult {
  const species = {
    AB: buildLookup(mcs, 'Code3-4_AB', 'Code3-4', 'Description3-4'),
    CD: buildLookup(mcs, 'Code3-4_CD', 'Code3-4', 'Description3-4'),
    KL: buildLookup(mcs, 'Code3-4_KL', 'Code3-4', 'Description3-4'),
  };
  const style = {
    AB: buildLookup(mcs, 'Code5_AB', 'Code5', 'Description5'),
    CD: buildLookup(mcs, 'Code5_CD', 'Code5', 'Description5'),
    KL: buildLookup(mcs, 'Code5_KL', 'Code5', 'Description5'),
  };
  const oil = {
    AB: buildLookup(mcs, 'Code8_AB', 'Code6-8', 'Description6-8'),
    CD: buildLookup(mcs, 'Code8_CD', 'Code6-8', 'Description6-8'),
    KL: buildLookup(mcs, 'Code8_KL', 'Code6-8', 'Description6-8'),
  };
  const canSize: Record<string, Map<string, CanSizeEntry>> = {
    A: buildCanSizeLookup(mcs, 'Code11_A'),
    B: buildCanSizeLookup(mcs, 'Code11_B'),
    C: buildCanSizeLookup(mcs, 'Code11_C'),
    D: buildCanSizeLookup(mcs, 'Code11_D'),
    KL: buildCanSizeLookup(mcs, 'Code11_KL'),
  };

  function decode(material: string) {
    const code2 = material.charAt(1).toUpperCase();
    const group = groupOf(material);
    const code34 = material.slice(2, 4).toUpperCase();
    const code5 = material.slice(4, 5).toUpperCase();
    const code68 = material.slice(5, 8).toUpperCase();
    const code911 = material.slice(8, 11).toUpperCase();
    const canKey = code2 === 'K' || code2 === 'L' ? 'KL' : code2;
    return {
      species: group ? species[group].get(code34) : undefined,
      style: group ? style[group].get(code5) : undefined,
      oilType: group ? oil[group].get(code68) : undefined,
      can: canSize[canKey] ? canSize[canKey].get(code911) : undefined,
    };
  }

  const materials = new Map<string, Material>();
  const pics = new Set<string>();

  for (const r of sheetRows(customerMaterialMaster, 'Ambient')) {
    const code = str(r['Material Code']).toUpperCase();
    if (!code || code.length !== 18 || materials.has(code)) continue;
    const dec = decode(code);
    const nwVal = r.NW;
    const packVal = r['Pack Size'];
    materials.set(code, {
      code,
      desc: str(r['Material Description']),
      nw: typeof nwVal === 'number' ? nwVal : null,
      pack: typeof packVal === 'number' ? packVal : null,
      bu: str(r.BU).toUpperCase(),
      species: dec.species || 'N/A',
      style: dec.style || 'N/A',
      pkg: dec.can?.desc || str(r['Packing Type']) || 'N/A',
      oilType: dec.oilType || '',
      oilDigit: code.slice(5, 8).toUpperCase(),
      masterStatus: 'verified',
      source: 'Customer Material Master',
    });
  }

  for (const r of sheetRows(customerMaterialMaster, 'Loins')) {
    const code = str(r['Material Code']).toUpperCase();
    if (code && !materials.has(code)) {
      materials.set(code, {
        code,
        desc: str(r['Material Description']),
        nw: null,
        pack: null,
        bu: 'LOINS',
        species: str(r.Species_1) || 'N/A',
        style: str(r['Chunk/Solid_1']) || 'N/A',
        pkg: 'Loins',
        oilType: 'N/A (Loins)',
        oilDigit: '',
        masterStatus: 'verified',
        source: 'Customer Material Master',
      });
    }
    const pic = str(r['Sales PIC']);
    if (pic) pics.add(pic);
  }

  const oilCodes: OilCodeEntry[] = [];
  (['AB', 'CD', 'KL'] as const).forEach((g) => oil[g].forEach((type, digit) => oilCodes.push({ group: g, digit, type })));

  const picAssignments: PicAssignment[] = [];
  for (const r of sheetRows(picForHtml, 'Sheet1')) {
    const buyer = str(r.Buyer);
    const shipTo = str(r['Ship to name']);
    const bu = str(r.BU);
    const pic = str(r['Sales PIC']);
    if (!buyer || !pic) continue;
    picAssignments.push({ buyer, shipTo, bu, pic });
    pics.add(pic);
  }

  const nonLoins = [...materials.values()].filter((m) => m.bu !== 'LOINS');
  const oilNA = nonLoins.filter((m) => !m.oilType).length;

  return {
    materials: [...materials.values()],
    oilCodes,
    picAssignments,
    pics: [...pics].sort((a, b) => a.localeCompare(b)),
    stats: { totalMaterials: materials.size, oilResolved: nonLoins.length - oilNA, oilNA },
  };
}

function sheet(wb: XLSX.WorkBook, name: string, aoa: unknown[][]) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: aoa[0].length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
}

/**
 * Writes the 5 sheets CLAUDE.md asked for (Materials, PIC Overrides, Oil Codes,
 * PICs, Users), plus one addition: "PIC Assignment" (Buyer+Ship-to+BU -> PIC),
 * since PIC_For_HTML's natural key doesn't fit the Customer-Code-keyed
 * "PIC Overrides" sheet (that one is for admin-remembered corrections, applied
 * per customer going forward — see store.ts rememberPic). Users is pre-filled
 * with every known PIC name; emails/roles are left blank for Michael to fill in.
 */
export function writeMastersWorkbook(result: BuildMastersResult): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  sheet(wb, 'Materials', [
    ['Material Code', 'Description', 'NW', 'Pack Size', 'BU', 'Species', 'Style', 'Packaging', 'Oil Type', 'Oil Digit', 'Master Status', 'Source'],
    ...result.materials.map((m) => [m.code, m.desc, m.nw, m.pack, m.bu, m.species, m.style, m.pkg, m.oilType, m.oilDigit, m.masterStatus, m.source]),
  ]);
  sheet(wb, 'PIC Overrides', [['Customer Code', 'Sales PIC']]);
  sheet(wb, 'Oil Codes', [
    ['Business Group', 'Oil Digit', 'Oil Type', 'Source'],
    ...result.oilCodes.map((o) => [o.group, o.digit, o.type, 'Official']),
  ]);
  sheet(wb, 'PICs', [['Sales PIC'], ...result.pics.map((p) => [p])]);
  sheet(wb, 'Users', [['Email', 'Sales PIC', 'Role'], ...result.pics.map((p) => ['', p, 'sales'])]);
  sheet(wb, 'PIC Assignment', [['Buyer', 'Ship-to', 'BU', 'Sales PIC'], ...result.picAssignments.map((a) => [a.buyer, a.shipTo, a.bu, a.pic])]);
  return wb;
}
