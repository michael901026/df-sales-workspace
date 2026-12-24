/**
 * Three-way merge of one DF row, used when two people changed the same row.
 *
 * base   = the version both people started from (last version synced with SharePoint)
 * mine   = the row on this screen, with unsaved edits
 * theirs = the version now in SharePoint
 *
 * A value only one side changed is kept automatically. A value both sides changed
 * to something different is a conflict, which only the user can settle.
 */
import { clone, MONTHS } from './util';
import type { Row } from './types';

export type Side = 'mine' | 'theirs';

export interface ConflictItem {
  key: string;
  label: string;
  mine: string | number;
  theirs: string | number;
}

export interface MergeResult {
  row: Row;
  /** Values both sides changed and no choice was given for. */
  conflicts: ConflictItem[];
  /** True when the merged row still holds something SharePoint doesn't have. */
  differsFromTheirs: boolean;
}

/** SharePoint stores numbers with ~15 significant digits, so never compare exactly. */
const sameNumber = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null ? (a ?? null) === (b ?? null) : Math.abs(a - b) < 1e-7;
const sameValue = (a: unknown, b: unknown) =>
  typeof a === 'number' || typeof b === 'number' ? sameNumber(a as number, b as number) : (a || '') === (b || '');

interface Unit {
  key: string;
  label: (r: Row) => string;
  same: (a: Row, b: Row) => boolean;
  copy: (from: Row, to: Row) => void;
  show: (r: Row) => string | number;
}

const MATERIAL_FIELDS = ['material', 'desc', 'nw', 'pack', 'bu', 'species', 'style', 'pkg', 'masterStatus'] as const;
const OIL_FIELDS = ['oilDigit', 'oilType', 'oilSource'] as const;

const copyFields = (from: Row, to: Row, keys: readonly (keyof Row)[]) => {
  for (const k of keys) (to as unknown as Record<string, unknown>)[k] = from[k];
};

const UNITS: Unit[] = [
  ...MONTHS.map((name, m): Unit => ({
    key: `m${m}`,
    label: (r) => `${name}-${r.year} (tons)`,
    same: (a, b) => sameNumber(a.qty[m] || 0, b.qty[m] || 0),
    copy: (from, to) => {
      to.qty[m] = from.qty[m];
    },
    show: (r) => r.qty[m] || 0,
  })),
  {
    key: 'pic',
    label: () => 'Sales PIC',
    same: (a, b) => a.pic === b.pic && (a.pendingPic?.to || '') === (b.pendingPic?.to || ''),
    copy: (from, to) => copyFields(from, to, ['pic', 'pendingPic']),
    show: (r) => (r.pendingPic ? `${r.pic} (change to ${r.pendingPic.to} requested)` : r.pic),
  },
  {
    key: 'material',
    label: () => 'Material',
    same: (a, b) => MATERIAL_FIELDS.every((k) => sameValue(a[k], b[k])),
    copy: (from, to) => copyFields(from, to, [...MATERIAL_FIELDS, ...OIL_FIELDS]),
    show: (r) => [r.material, r.desc, `(${r.masterStatus})`].filter(Boolean).join(' '),
  },
  {
    key: 'status',
    label: () => 'Approval',
    same: (a, b) => a.status === b.status,
    copy: (from, to) => copyFields(from, to, ['status']),
    show: (r) => r.status,
  },
  {
    key: 'verifySap',
    label: () => 'SAP check',
    same: (a, b) => a.verifySap === b.verifySap,
    copy: (from, to) => copyFields(from, to, ['verifySap']),
    show: (r) => (r.verifySap ? 'to verify' : 'verified'),
  },
  {
    key: 'note',
    label: () => 'Note',
    same: (a, b) => sameValue(a.note, b.note),
    copy: (from, to) => copyFields(from, to, ['note']),
    show: (r) => r.note || '',
  },
];

/** Do two versions of a row hold the same user-editable values? */
export const sameRow = (a: Row, b: Row): boolean => UNITS.every((u) => u.same(a, b));

export function mergeRow(base: Row, mine: Row, theirs: Row, choices: Record<string, Side> = {}): MergeResult {
  const row = clone(theirs);
  const conflicts: ConflictItem[] = [];
  for (const u of UNITS) {
    if (u.same(base, mine) || u.same(mine, theirs)) continue; // nothing of mine to keep
    if (!u.same(base, theirs)) {
      if (choices[u.key] === 'theirs') continue;
      if (choices[u.key] !== 'mine') conflicts.push({ key: u.key, label: u.label(mine), mine: u.show(mine), theirs: u.show(theirs) });
    }
    u.copy(mine, row);
  }
  return { row, conflicts, differsFromTheirs: !sameRow(row, theirs) };
}
