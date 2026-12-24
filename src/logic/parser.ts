/**
 * Reads DF workbooks (AMEA / AMER / EUROPE / Loins) into a normalised row model.
 * Layout rules (verified against DF12 files):
 *  - Data sheets are named DFxx_YYYY or Loins_YYYY; header row contains "Sales PIC" and "Material Code".
 *  - Carton-native files (AMEA, AMER) have two month blocks: cartons first, tons second.
 *    Current-round tons are recalculated from cartons (tons formulas in the file can be stale).
 *    If the tons cell is a typed number (not a formula) it is a deliberate override and is used as-is;
 *    the same applies when there are no cartons or no NW/Pack.
 *    "Last Round" rows always use the tons block.
 *  - Tons-native files (EUROPE, Loins) have one month block in tons.
 * Ported from reference/v2-source/js/parser.js.
 */
import * as XLSX from 'xlsx';
import { config } from './config';
import { cleanTons } from './units';
import { num, text } from './util';
import type { Dataset, ParseResult, Row, Uom } from './types';

const SHEET_RE = /^(DF\d+|Loins)_(20\d\d)$/i;
const MONTH_RE = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-\s']?(\d{2,4})$/i;

const FIELD_ALIASES: Record<string, string[]> = {
  pic: ['sales pic'],
  priority: ['priority'],
  zone: ['zone'],
  dest: ['end destination'],
  factory: ['factory'],
  custCode: ['customer code'],
  buyer: ['buyer'],
  shipToCode: ['ship to name code', 'ship to code'],
  shipTo: ['ship to name'],
  material: ['material code'],
  desc: ['material description'],
  nw: ['nw'],
  pack: ['pack size'],
  bu: ['bu'],
  species: ['species', 'species_1'],
  style: ['style', 'chunk/solid', 'chunk/solid_1'],
  pkg: ['pkg group', 'type'],
  oilDigit: ['oil digit/ yield loin', 'oil digit'],
  oilType: ['oil type/ fish loin', 'oil type'],
  yieldLoin: ['yield loin'],
  fishLoin: ['fish loin'],
};

const norm = (s: unknown) => text(s).toLowerCase().replace(/\s+/g, ' ');

export function detectRegion(fileName: string, sheetName: string): string {
  const f = `${fileName} ${sheetName}`.toUpperCase();
  if (/LOINS/.test(f)) return 'LOINS';
  if (/AMEA/.test(f)) return 'AMEA';
  if (/AMER/.test(f)) return 'AMER';
  if (/EUROPE|[_\s]EU[_\s.]/.test(f)) return 'EUROPE';
  return 'OTHER';
}

function detectRound(fileName: string, sheetName: string): string {
  const m = `${fileName} ${sheetName}`.match(/DF\s?(\d{1,2})/i);
  return m ? `DF${m[1]}` : 'DF';
}

function isMonthHeader(v: unknown): boolean {
  if (v instanceof Date) return true;
  if (typeof v === 'number' && v > 30000 && v < 80000) return true; // Excel serial date
  return MONTH_RE.test(text(v));
}

function findHeader(aoa: unknown[][]): number {
  for (let r = 0; r < Math.min(aoa.length, 15); r++) {
    const cells = (aoa[r] || []).map(norm);
    if (cells.includes('sales pic') && cells.includes('material code')) return r;
  }
  return -1;
}

function mapColumns(header: unknown[]): { cols: Record<string, number>; blocks: number[] } {
  const cols: Record<string, number> = {};
  const used = new Set<number>();
  const normed = header.map(norm);
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    for (const a of aliases) {
      const idx = normed.findIndex((h, i) => h === a && !used.has(i));
      if (idx >= 0) {
        cols[field] = idx;
        used.add(idx);
        break;
      }
    }
  }
  // month blocks: consecutive runs of 12 month headers
  const blocks: number[] = [];
  for (let i = 0; i < header.length; i++) {
    if (isMonthHeader(header[i])) {
      let j = i;
      while (j < header.length && isMonthHeader(header[j])) j++;
      if (j - i >= 12) blocks.push(i);
      i = j;
    }
  }
  return { cols, blocks };
}

/** Parse one SheetJS workbook. Returns {datasets, warnings}. */
export function parseWorkbook(wb: XLSX.WorkBook, fileName: string): ParseResult {
  const datasets: Dataset[] = [];
  const warnings: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const m = sheetName.trim().match(SHEET_RE);
    if (!m) continue;
    const year = Number(m[2]);
    const ws = wb.Sheets[sheetName];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true }) as unknown[][];
    const origin = XLSX.utils.decode_range(ws['!ref'] || 'A1'); // aoa[0] = first used row/col of the sheet
    let brokenTons = 0;
    const h = findHeader(aoa);
    if (h < 0) {
      warnings.push(`${fileName} › ${sheetName}: header row not found, skipped.`);
      continue;
    }
    const { cols, blocks } = mapColumns(aoa[h]);
    if (!blocks.length) {
      warnings.push(`${fileName} › ${sheetName}: no 12-month block found, skipped.`);
      continue;
    }
    const region = detectRegion(fileName, sheetName);
    const round = detectRound(fileName, sheetName);
    const nativeUom: Uom = blocks.length >= 2 ? 'cartons' : 'tons';
    const rows: Row[] = [];

    for (let r = h + 1; r < aoa.length; r++) {
      const line = aoa[r] || [];
      const g = (f: string) => (cols[f] == null ? null : line[cols[f]]);
      const priority = text(g('priority'));
      const material = text(g('material'));
      if (!priority || (!material && !text(g('pic')))) continue;

      const row: Row = {
        id: `${round}|${region}|${year}|r${r + origin.s.r + 1}`,
        round,
        region,
        year,
        sheet: sheetName,
        srcRow: r + origin.s.r + 1,
        nativeUom,
        pic: text(g('pic')),
        priority,
        zone: text(g('zone')),
        dest: text(g('dest')),
        factory: text(g('factory')),
        custCode: text(g('custCode')),
        buyer: text(g('buyer')),
        shipToCode: text(g('shipToCode')),
        shipTo: text(g('shipTo')),
        material,
        desc: text(g('desc')),
        nw: num(g('nw')),
        pack: num(g('pack')),
        bu: text(g('bu')).toUpperCase(),
        species: text(g('species')) || 'N/A',
        style: text(g('style')) || 'N/A',
        pkg: text(g('pkg')) || 'N/A',
        oilDigit: '',
        oilType: '',
        oilSource: '',
        origin: 'file',
        status: 'active',
        masterStatus: 'verified',
        pendingPic: null,
        verifySap: false,
        qty: new Array(12).fill(0),
        base: null,
        baseNative: nativeUom === 'cartons' ? new Array(12).fill(null) : null,
      };

      const isLoins = region === 'LOINS' || row.bu.startsWith('LOINS');
      if (isLoins) {
        row.pkg = 'Loins';
        row.yieldLoin = num(g('yieldLoin'));
        row.fishLoin = text(g('fishLoin'));
      } else {
        row.oilDigit = text(g('oilDigit'));
        const ot = text(g('oilType'));
        if (ot) {
          row.oilType = ot;
          row.oilSource = 'file';
        }
      }

      const A = blocks[0];
      const B = blocks[1];
      const useTonsBlock = priority === config.rules.lastRoundLabel;
      for (let i = 0; i < 12; i++) {
        let tons = 0;
        if (nativeUom === 'tons') {
          tons = num(line[A + i]) || 0;
        } else {
          const cart = num(line[A + i]) || 0;
          const tb = num(line[B + i]) || 0;
          row.baseNative![i] = num(line[A + i]);
          // A typed number in the tons block (no formula) is a deliberate override and wins over cartons.
          const tonsCell = ws[XLSX.utils.encode_cell({ r: r + origin.s.r, c: B + i + origin.s.c })];
          const typedTons = !!tonsCell && !tonsCell.f && typeof tonsCell.v === 'number' && tonsCell.v !== 0;
          if (tonsCell && tonsCell.f && /#REF!/i.test(tonsCell.f) && cart) brokenTons++;
          if (!useTonsBlock && !typedTons && cart && row.nw && row.nw > 0 && row.pack && row.pack > 0) {
            tons = (cart * row.nw * row.pack) / 1e6;
          } else {
            tons = tb;
          }
        }
        row.qty[i] = cleanTons(tons) ?? 0;
      }
      row.base = row.qty.slice();
      rows.push(row);
    }

    if (brokenTons) {
      warnings.push(
        `${fileName} › ${sheetName}: ${brokenTons} tons cell(s) have a broken formula (#REF!). Tons were recalculated from cartons × NW × pack.`
      );
    }
    datasets.push({ region, round, year, sheetName, nativeUom, fileName, rows });
  }

  if (!datasets.length) {
    warnings.push(`${fileName}: no sheet named like DF12_2027 or Loins_2027 was found.`);
  }
  return { datasets, warnings };
}
