/**
 * Excel exports (SheetJS). All exports exclude rejected rows.
 * Ported from reference/v2-source/js/exporter.js. The original `writeBook`/`download`
 * (browser Blob + <a> click) is split out: these functions return XLSX.WorkBook
 * objects, and src/ui wires them to a real download in a later phase.
 */
import * as XLSX from 'xlsx';
import { MONTHS } from './util';
import { fromTons } from './units';
import type { Store } from './store';
import type { Masters, Row } from './types';

const r3 = (v: number | null | undefined) => (v == null ? null : Math.round(v * 1000) / 1000);
const approval = (r: Row) => (r.status === 'pending' ? 'Pending approval' : r.pendingPic ? 'PIC change pending' : 'Approved');
const masterLabel = (r: Row) =>
  ({ verified: 'Verified', unverified: 'Unverified (new item)', temp: 'Temp code' }[r.masterStatus] || r.masterStatus);

/**
 * Formula-injection guard (spec PART C4): a text cell starting with = + - @ or a
 * tab/CR can be interpreted as a formula by some spreadsheet tools on export/import.
 * Not present in the v2 prototype's exporter; added here per the spec's safety rules.
 */
export function guardFormulaInjection(v: unknown): unknown {
  if (typeof v !== 'string' || v === '') return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function sheet(wb: XLSX.WorkBook, name: string, aoa: unknown[][], widths?: number[]) {
  const guarded = aoa.map((line) => line.map(guardFormulaInjection));
  const ws = XLSX.utils.aoa_to_sheet(guarded);
  if (widths) ws['!cols'] = widths.map((w) => ({ wch: w }));
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: aoa[0].length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
}

/** Carton value for month m. Unedited months return exactly what the file had (even blank, e.g. typed-tons rows). */
export function nativeCartons(r: Row, m: number): number | null {
  if (r.baseNative && r.base && Math.abs((r.base[m] || 0) - (r.qty[m] || 0)) < 1e-9) return r.baseNative[m];
  const c = fromTons(r.qty[m], 'cartons', r);
  return c == null ? null : r3(c);
}

/** DF workbook in the original column order + audit columns, one sheet per region/year. */
export function exportDf(store: Store, rows: Row[]): XLSX.WorkBook {
  const summary = store.changeSummary();
  const wb = XLSX.utils.book_new();
  const groups = new Map<string, Row[]>();
  rows
    .filter((r) => r.status !== 'rejected')
    .forEach((r) => {
      const k = `${r.region}|${r.year}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    });
  const single = new Set(rows.map((r) => r.region)).size === 1;
  for (const [k, list] of groups) {
    const [region, year] = k.split('|');
    const yy = String(year).slice(2);
    const cartonNative = list.some((r) => r.nativeUom === 'cartons');
    const months = MONTHS.map((m) => `${m}-${yy}`);
    const head = [
      'Sales PIC', 'Priority', 'Zone', 'End Destination', 'Factory', 'Customer Code', 'Buyer', 'Ship to name code', 'Ship to name',
      'Material Code', 'Material Description', 'NW', 'Pack Size', 'BU', ...months, `TTL ${yy}`,
    ];
    if (cartonNative) head.push('', ...months.map((m) => `${m} (Tons)`), `TTL ${yy} (Tons)`);
    head.push(
      'Species', 'Style', 'Packaging', 'Oil Digit', 'Oil Type', 'Oil Type Source', 'Row ID', 'Change Type',
      'Approval Status', 'Master Status', 'Verify in SAP', 'Last Changed By', 'Last Changed At', 'Note'
    );
    const aoa: unknown[][] = [head];
    for (const r of list) {
      const s = summary.get(r.id);
      const line: unknown[] = [r.pic, r.priority, r.zone, r.dest, r.factory, r.custCode, r.buyer, r.shipToCode, r.shipTo, r.material, r.desc, r.nw, r.pack, r.bu];
      const main = cartonNative ? MONTHS.map((_, m) => nativeCartons(r, m)) : r.qty.map(r3);
      line.push(...main, r3(main.reduce<number>((a, b) => a + (b || 0), 0)));
      if (cartonNative) line.push('', ...r.qty.map(r3), r3(r.qty.reduce((a, b) => a + b, 0)));
      line.push(
        r.species, r.style, r.pkg, r.oilDigit, r.oilType, r.oilSource, r.id, store.changeTypeLabel(r, s),
        approval(r), masterLabel(r), r.verifySap ? 'Yes' : '', s ? s.by : '', s ? s.at : '', r.note || ''
      );
      aoa.push(line);
    }
    sheet(wb, single ? `${list[0].round}_${year}` : `${region}_${year}`, aoa);
  }
  addLogSheets(store, wb, rows);
  return wb;
}

function addLogSheets(store: Store, wb: XLSX.WorkBook, rows: Row[]) {
  const ids = new Set(rows.map((r) => r.id));
  const log = store.state.log.filter((e) => !e.rowId || ids.has(e.rowId));
  sheet(wb, 'Change Log', [
    ['When', 'Who', 'Type', 'Row ID', 'Region', 'Customer', 'Material', 'Field', 'Before', 'After', 'Note'],
    ...log.map((e) => {
      const r = store.byId(e.rowId) || ({} as Partial<Row>);
      return [e.at, e.by, e.type, e.rowId, r.region, r.custCode, r.material, e.field, e.before, e.after, e.note];
    }),
  ]);
  const fresh = rows.filter((r) => r.origin === 'added');
  sheet(wb, 'Added & New Items', [
    ['Row ID', 'Region', 'Year', 'Priority', 'PIC', 'Customer Code', 'Buyer', 'Material Code', 'Description', 'Master Status', 'Approval Status', 'Verify in SAP', 'Total Tons', 'Created By', 'Created At', 'Note'],
    ...fresh.map((r) => [
      r.id, r.region, r.year, r.priority, r.pic, r.custCode, r.buyer, r.material, r.desc, masterLabel(r),
      r.status === 'rejected' ? 'Rejected' : approval(r), r.verifySap ? 'Yes' : '', r3(r.qty.reduce((a, b) => a + b, 0)),
      r.createdBy, r.createdAt, r.note,
    ]),
  ]);
}

/** Long format for Power BI: one line per row × month with tons, cartons and cans. */
export function exportPowerBi(store: Store, rows: Row[]): XLSX.WorkBook {
  const summary = store.changeSummary();
  const head = [
    'Row ID', 'Round', 'Region', 'Year', 'Month', 'Month Date', 'Priority', 'Sales PIC', 'Zone', 'End Destination', 'Factory',
    'Customer Code', 'Buyer', 'Ship-to Code', 'Ship-to', 'Material Code', 'Material Description', 'BU', 'Species', 'Style',
    'Packaging', 'Oil Type', 'Oil Type Source', 'NW', 'Pack Size', 'Tons', 'Cartons', 'Cans', 'Origin', 'Approval Status',
    'Master Status', 'Change Type',
  ];
  const aoa: unknown[][] = [head];
  for (const r of rows) {
    if (r.status === 'rejected') continue;
    const ct = store.changeTypeLabel(r, summary.get(r.id));
    r.qty.forEach((t, m) => {
      if (!t) return;
      aoa.push([
        r.id, r.round, r.region, r.year, MONTHS[m], `${r.year}-${String(m + 1).padStart(2, '0')}-01`, r.priority, r.pic, r.zone,
        r.dest, r.factory, r.custCode, r.buyer, r.shipToCode, r.shipTo, r.material, r.desc, r.bu, r.species, r.style, r.pkg,
        r.oilType, r.oilSource, r.nw, r.pack, r3(t), r3(fromTons(t, 'cartons', r)), r3(fromTons(t, 'cans', r)), r.origin,
        approval(r), masterLabel(r), ct,
      ]);
    });
  }
  const wb = XLSX.utils.book_new();
  sheet(wb, 'DF_Long', aoa);
  return wb;
}

/** Master workbook — also the import template (edit and re-import). */
export function exportMasters(store: Store): XLSX.WorkBook {
  const S = store.state;
  const ms = S.masters as Masters;
  const wb = XLSX.utils.book_new();
  sheet(wb, 'Materials', [
    ['Material Code', 'Description', 'NW', 'Pack Size', 'BU', 'Species', 'Style', 'Packaging', 'Oil Type', 'Oil Digit', 'Master Status', 'Source'],
    ...[...ms.materials.values()].map((m) => [m.code, m.desc, m.nw, m.pack, m.bu, m.species, m.style, m.pkg, m.oilType, m.oilDigit, m.masterStatus, m.source]),
  ]);
  sheet(wb, 'Customers', [
    ['Customer Code', 'Buyer', 'Zone', 'End Destination', 'Factory', 'Region', 'Default PIC', 'Ship-to Codes'],
    ...[...ms.customers.values()].map((c) => [c.custCode, c.buyer, c.zone, c.dest, c.factory, c.region, c.defaultPic, [...c.shipTos.keys()].join(', ')]),
  ]);
  sheet(wb, 'PIC Overrides', [['Customer Code', 'Sales PIC'], ...Object.entries(S.masterAdds.picOverrides)]);
  // Official entries are keyed "GROUP:digit" (see src/logic/oil.ts groupOf) since the
  // same 3-char digit means different oils in different business groups (AB/CD/KL).
  // Learned entries are plain digits (learn() has no group context).
  const splitKey = (k: string): [string, string] => (k.includes(':') ? (k.split(':') as [string, string]) : ['', k]);
  const oilRows: Array<[string, string, string, string]> = [];
  S.learnedOil.forEach((t, d) => oilRows.push(['', d, t, 'Learned from AMEA']));
  S.officialOil.forEach((t, k) => {
    const [group, digit] = splitKey(k);
    oilRows.push([group, digit, t, 'Official']);
  });
  sheet(wb, 'Oil Codes', [['Business Group', 'Oil Digit', 'Oil Type', 'Source'], ...oilRows.sort()]);
  sheet(wb, 'PICs', [['Sales PIC'], ...ms.pics.map((p) => [p])]);
  return wb;
}

/** Reads a masters workbook produced by exportMasters (or the same layout). */
export function readMasters(wb: XLSX.WorkBook) {
  const get = (name: string): Record<string, unknown>[] => (wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' }) : []);
  const materials = get('Materials')
    .filter((m) => m['Material Code'])
    .map((m) => ({
      code: String(m['Material Code']).trim().toUpperCase(),
      desc: m.Description as string,
      nw: Number(m.NW) || null,
      pack: Number(m['Pack Size']) || null,
      bu: m.BU as string,
      species: (m.Species as string) || 'N/A',
      style: (m.Style as string) || 'N/A',
      pkg: (m.Packaging as string) || 'N/A',
      oilType: m['Oil Type'] as string,
      oilDigit: m['Oil Digit'] as string,
      masterStatus: 'verified' as const,
      source: 'Imported master',
    }));
  const picOverrides: Record<string, string> = {};
  get('PIC Overrides').forEach((o) => {
    if (o['Customer Code'] && o['Sales PIC']) picOverrides[String(o['Customer Code']).trim()] = String(o['Sales PIC']).trim();
  });
  const oilMap = new Map<string, string>();
  get('Oil Codes')
    .filter((o) => o.Source === 'Official' || !o.Source)
    .forEach((o) => {
      if (!o['Oil Digit'] || !o['Oil Type']) return;
      const digit = String(o['Oil Digit']).toUpperCase();
      const group = o['Business Group'] ? String(o['Business Group']).toUpperCase() : '';
      oilMap.set(group ? `${group}:${digit}` : digit, String(o['Oil Type']).trim());
    });
  const pics = get('PICs').map((p) => String(p['Sales PIC']).trim()).filter(Boolean);
  return { materials, picOverrides, pics, oil: oilMap };
}

export function exportLog(store: Store): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  addLogSheets(store, wb, store.state.rows);
  return wb;
}
