/** Filter state shared by dashboard and grid, plus the row selectors that apply it. Ported from ui__viewstate.js. */
import { useSyncExternalStore } from 'react';
import { createEmitter } from '../logic/util';
import { config } from '../logic/config';
import { store } from '../data/store';
import type { Row } from '../logic/types';

const LR = config.rules.lastRoundLabel;
const bus = createEmitter<unknown>();

export interface Filters {
  region: string;
  year: string;
  pic: string;
  priority: string;
  approval: string;
  search: string;
  uom: 'tons' | 'cartons' | 'cans';
  cross: Record<string, string>;
  health: { label: string; test: (r: Row) => boolean } | null;
  editableOnly: boolean;
}

export const f: Filters = {
  region: '',
  year: '',
  pic: '',
  priority: 'current',
  approval: '',
  search: '',
  uom: 'tons',
  cross: {},
  health: null,
  editableOnly: false,
};

export const CROSS_LABEL: Record<string, string> = {
  species: 'Species',
  oilType: 'Oil type',
  pkg: 'Packaging',
  style: 'Style',
  pic: 'PIC',
  zone: 'Zone',
  bu: 'BU',
  priority: 'Priority',
  buyer: 'Customer',
};

let version = {};
export function set(patch: Partial<Filters>) {
  Object.assign(f, patch);
  version = {};
  bus.emit('change', f);
}
export function toggleCross(field: string, value: string) {
  if (f.cross[field] === value) delete f.cross[field];
  else f.cross[field] = value;
  version = {};
  bus.emit('change', f);
}
export function clearCross(field?: string) {
  if (field) delete f.cross[field];
  else f.cross = {};
  version = {};
  bus.emit('change', f);
}

function baseMatch(r: Row, exceptCross?: string): boolean {
  if (f.region && r.region !== f.region) return false;
  if (f.year && String(r.year) !== String(f.year)) return false;
  if (f.pic && r.pic !== f.pic) return false;
  if (f.approval === 'approved' && (r.status === 'pending' || r.pendingPic)) return false;
  if (f.approval === 'pending' && !(r.status === 'pending' || r.pendingPic)) return false;
  if (f.approval === 'attention' && !(r.status === 'pending' || r.pendingPic || r.masterStatus !== 'verified' || r.verifySap)) return false;
  if (f.search) {
    const q = f.search.toLowerCase();
    const fields: Array<string | undefined> = [r.material, r.desc, r.custCode, r.buyer, r.shipTo, r.pic, r.dest];
    if (!fields.some((v) => (v || '').toLowerCase().includes(q))) return false;
  }
  for (const [k, v] of Object.entries(f.cross)) {
    if (k !== exceptCross && k !== 'priority' && ((r as unknown as Record<string, string>)[k] || 'N/A') !== v) return false;
  }
  if (f.health && !f.health.test(r)) return false;
  return true;
}
function priorityMatch(r: Row, exceptCross?: string): boolean {
  if (exceptCross !== 'priority' && f.cross.priority && r.priority !== f.cross.priority) return false;
  if (f.priority === 'current') return r.priority !== LR;
  if (f.priority === 'all') return true;
  return r.priority === f.priority;
}
export function matches(r: Row, opts: { exceptCross?: string } = {}): boolean {
  return r.status !== 'rejected' && baseMatch(r, opts.exceptCross) && priorityMatch(r, opts.exceptCross);
}
export function rows(opts: { exceptCross?: string } = {}): Row[] {
  return store.state.rows.filter((r) => matches(r, opts));
}
export function lastRoundRows(): Row[] {
  return store.state.rows.filter((r) => r.priority === LR && baseMatch(r));
}

export function useViewState(): Filters {
  useSyncExternalStore(
    (cb) => bus.on('change', cb),
    () => version
  );
  return f;
}

/** Opaque token that changes identity whenever the filters change — use as a memo/effect dependency. */
export function getViewVersion(): unknown {
  return version;
}
