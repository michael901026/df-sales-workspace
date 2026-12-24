/**
 * Single source of truth for the workspace.
 * All mutations go through the action methods below so that every change is
 * validated, logged (audit trail), undoable, and marked dirty for persistence.
 * Ported from reference/v2-source/js/store.js.
 */
import * as rules from './rules';
import { config } from './config';
import * as masters from './masters';
import * as oil from './oil';
import { cleanTons } from './units';
import { clone, createEmitter, MONTHS, nowIso, uid } from './util';
import type { Dataset, LogEntry, MasterAdds, Masters, Material, Row, User } from './types';

const cfg = config.rules;

export interface Draft {
  region: string;
  year: number;
  pic: string;
  priority: string;
  zone?: string;
  dest?: string;
  factory?: string;
  custCode: string;
  buyer?: string;
  shipToCode?: string;
  shipTo?: string;
  material: string;
  desc?: string;
  nw?: number | null;
  pack?: number | null;
  bu?: string;
  species?: string;
  style?: string;
  pkg?: string;
  oilDigit?: string;
  oilType?: string;
  masterStatus?: Row['masterStatus'];
  qty: number[];
  note?: string;
}

interface UndoEntry {
  label: string;
  rows: Array<[string, Row | null]>;
  logLen: number;
  masterAdds: MasterAdds;
  seq: { temp: number; added: number };
}

export class UserFacingError extends Error {
  userFacing = true;
}

export function createStore() {
  const bus = createEmitter<{ kind: string; ids: string[] } | { rows: number; picAutoApplied?: number; restored?: boolean } | User>();

  const state = {
    meta: { round: '', files: [] as string[], loadedAt: null as string | null, loadedBy: '' },
    rows: [] as Row[],
    index: new Map<string, Row>(),
    log: [] as LogEntry[],
    masterAdds: { materials: [], picOverrides: {}, pics: [] } as MasterAdds,
    officialOil: new Map<string, string>(),
    seq: { temp: 0, added: 0 },
    user: { name: 'Admin', role: 'admin' } as User,
    masters: null as Masters | null,
    learnedOil: new Map<string, string>(),
  };
  const undoStack: UndoEntry[] = [];
  const dirty = { rows: new Set<string>(), log: [] as LogEntry[], deleted: new Set<string>() };

  const byId = (id: string) => state.index.get(id);
  const reindex = () => {
    state.index = new Map(state.rows.map((r) => [r.id, r]));
  };
  function rebuildDerived() {
    state.learnedOil = oil.classify(state.rows, state.officialOil);
    state.masters = masters.build(state.rows, state.masterAdds);
  }
  function snapshot(label: string, ids: string[]) {
    undoStack.push({
      label,
      rows: ids.map((id): [string, Row | null] => [id, byId(id) ? clone(byId(id)!) : null]),
      logLen: state.log.length,
      masterAdds: clone(state.masterAdds),
      seq: { ...state.seq },
    });
    if (undoStack.length > 100) undoStack.shift();
  }
  function log(entry: Omit<LogEntry, 'id' | 'at' | 'by'>): LogEntry {
    const e: LogEntry = { id: uid('L'), at: nowIso(), by: state.user.name, ...entry };
    state.log.push(e);
    dirty.log.push(e);
    return e;
  }
  function touch(ids: string[], kind: string) {
    ids.forEach((id) => dirty.rows.add(id));
    bus.emit('change', { kind, ids });
  }
  const fail = (msg: string): never => {
    throw new UserFacingError(msg);
  };

  function loadDatasets(datasets: Dataset[], files: string[]) {
    if (!rules.isAdmin(state.user)) fail('Only an admin can upload a new DF round.');
    state.rows = datasets.flatMap((d) => d.rows);
    state.log = [];
    undoStack.length = 0;
    state.meta = { round: datasets[0] ? datasets[0].round : '', files, loadedAt: nowIso(), loadedBy: state.user.name };
    reindex();
    const ov = state.masterAdds.picOverrides;
    let applied = 0;
    for (const r of state.rows) {
      const to = ov[r.custCode];
      if (to && r.priority !== cfg.lastRoundLabel && r.pic !== to) {
        log({ rowId: r.id, type: 'PIC_AUTO', field: 'pic', before: r.pic, after: to, note: 'Remembered customer → PIC rule' });
        r.pic = to;
        applied++;
      }
    }
    rebuildDerived();
    state.rows.forEach((r) => dirty.rows.add(r.id));
    bus.emit('loaded', { rows: state.rows.length, picAutoApplied: applied });
    return { rows: state.rows.length, picAutoApplied: applied };
  }

  /** changes: [{id, m, tons}] — tons already converted from the entry UOM. */
  function setQty(changes: Array<{ id: string; m: number; tons: number }>, opts: { uom?: string; source?: string } = {}) {
    const { uom = 'tons', source = 'grid' } = opts;
    const valid: typeof changes = [];
    const rejected: Array<(typeof changes)[number] & { reason: string }> = [];
    for (const c of changes) {
      const row = byId(c.id);
      const chk = rules.canEditQty(state.user, row, c.m);
      if (!chk.ok) {
        rejected.push({ ...c, reason: chk.reason! });
        continue;
      }
      if (!(c.tons >= 0)) {
        rejected.push({ ...c, reason: 'Quantity must be zero or positive' });
        continue;
      }
      if (Math.abs((row!.qty[c.m] || 0) - c.tons) < 1e-9) continue;
      valid.push(c);
    }
    if (valid.length) {
      const ids = [...new Set(valid.map((c) => c.id))];
      snapshot(`Edit ${valid.length} cell(s)`, ids);
      for (const c of valid) {
        const row = byId(c.id)!;
        const before = row.qty[c.m];
        row.qty[c.m] = cleanTons(c.tons) ?? 0;
        log({
          rowId: row.id,
          type: 'QTY',
          field: MONTHS[c.m] + '-' + row.year,
          before,
          after: row.qty[c.m],
          uom: 'tons',
          note: source === 'paste' ? `Pasted (${uom})` : `Entered in ${uom}`,
        });
      }
      touch(ids, 'qty');
    }
    return { applied: valid.length, rejected };
  }

  function rememberPic(rows: Row[], pic: string) {
    new Set(rows.map((r) => r.custCode).filter(Boolean)).forEach((c) => {
      state.masterAdds.picOverrides[c] = pic;
    });
  }

  function reassignPic(ids: string[], newPic: string, opts: { reason?: string; remember?: boolean } = {}) {
    const { reason = '', remember = false } = opts;
    if (!newPic) fail('Choose the new Sales PIC.');
    const rows = ids.map(byId).filter((r): r is Row => !!r && rules.canReassignPic(state.user, r) && r.pic !== newPic);
    if (!rows.length) fail('Nothing to change: rows are not yours, are Last Round, or already have this PIC.');
    const pending = rules.needsApproval(state.user);
    snapshot(`Reassign PIC (${rows.length})`, rows.map((r) => r.id));
    for (const r of rows) {
      if (pending) {
        r.pendingPic = { to: newPic, by: state.user.name, at: nowIso(), reason, remember };
        log({ rowId: r.id, type: 'PIC_REQUEST', field: 'pic', before: r.pic, after: newPic, note: reason });
      } else {
        log({ rowId: r.id, type: 'PIC_CHANGE', field: 'pic', before: r.pic, after: newPic, note: reason });
        r.pic = newPic;
        r.pendingPic = null;
      }
    }
    if (remember && !pending) rememberPic(rows, newPic);
    rebuildDerived();
    touch(rows.map((r) => r.id), 'pic');
    return { changed: rows.length, pending };
  }

  function nextTempCode(): string {
    state.seq.temp += 1;
    return cfg.tempCodePrefix + String(state.seq.temp).padStart(4, '0');
  }

  /** Duplicate = same region/year/customer/ship-to/factory/material/priority, not rejected. */
  function findDuplicate(d: {
    region: string;
    year: number;
    custCode: string;
    shipToCode?: string | null;
    factory?: string | null;
    material: string;
    priority: string;
  }) {
    return state.rows.find(
      (r) =>
        r.status !== 'rejected' &&
        r.region === d.region &&
        r.year === d.year &&
        r.custCode === d.custCode &&
        (r.shipToCode || '') === (d.shipToCode || '') &&
        (r.factory || '') === (d.factory || '') &&
        r.material === d.material &&
        r.priority === d.priority
    );
  }

  function addRows(drafts: Draft[]) {
    const allowed = rules.allowedAddPriorities(state.user);
    const created: Row[] = [];
    const pending = rules.needsApproval(state.user);
    for (const d of drafts) {
      if (!allowed.includes(d.priority)) fail(`You cannot add ${d.priority} rows.`);
      if (!d.custCode || !d.material || !d.pic) fail('Customer, material and Sales PIC are required.');
      if (findDuplicate(d)) fail(`A row for ${d.material} / ${d.custCode} / ${d.priority} already exists. Update that row instead.`);
    }
    state.seq.added += drafts.length;
    const ids = drafts.map((d, i) => `ADD|${d.region}|${d.year}|${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 5)}`);
    snapshot(`Add ${drafts.length} row(s)`, ids);
    drafts.forEach((d, i) => {
      const row: Row = {
        id: ids[i],
        round: state.meta.round,
        region: d.region,
        year: d.year,
        sheet: '',
        srcRow: null,
        nativeUom: d.region === 'AMEA' || d.region === 'AMER' ? 'cartons' : 'tons',
        pic: d.pic,
        priority: d.priority,
        zone: d.zone || '',
        dest: d.dest || '',
        factory: d.factory || '',
        custCode: d.custCode,
        buyer: d.buyer || '',
        shipToCode: d.shipToCode || '',
        shipTo: d.shipTo || '',
        material: d.material,
        desc: d.desc || '',
        nw: d.nw || null,
        pack: d.pack || null,
        bu: (d.bu || '').toUpperCase(),
        species: d.species || 'N/A',
        style: d.style || 'N/A',
        pkg: d.pkg || 'N/A',
        oilDigit: d.oilDigit || '',
        oilType: d.oilType || '',
        oilSource: d.oilType ? 'manual' : '',
        origin: 'added',
        status: pending ? 'pending' : 'active',
        masterStatus: d.masterStatus || 'verified',
        pendingPic: null,
        verifySap: (cfg.verifyAgainstSapPriorities as string[]).includes(d.priority),
        qty: d.qty.map((t) => cleanTons(t || 0) ?? 0),
        base: new Array(12).fill(0),
        baseNative: null,
        createdBy: state.user.name,
        createdAt: nowIso(),
        note: d.note || '',
      };
      state.rows.push(row);
      state.index.set(row.id, row);
      created.push(row);
      log({
        rowId: row.id,
        type: 'ROW_ADD',
        field: 'row',
        before: '',
        after: `${row.material} / ${row.custCode} / ${row.priority}`,
        note: [row.masterStatus !== 'verified' ? `New item (${row.masterStatus})` : '', d.note].filter(Boolean).join(' · '),
      });
    });
    rebuildDerived();
    touch(ids, 'add');
    return { created: created.length, pending, ids };
  }

  function review(kind: 'pic' | 'row' | 'sap' | 'material', keys: string[], decision: 'approve' | 'reject', note = '') {
    if (!rules.isAdmin(state.user)) fail('Only an admin can approve or reject.');
    const approve = decision === 'approve';
    let ids: string[] = [];
    if (kind === 'pic') {
      const rows = keys.map(byId).filter((r): r is Row => !!r && !!r.pendingPic);
      ids = rows.map((r) => r.id);
      snapshot(`${approve ? 'Approve' : 'Reject'} PIC change`, ids);
      for (const r of rows) {
        const p = r.pendingPic!;
        log({ rowId: r.id, type: approve ? 'APPROVE' : 'REJECT', field: 'pic', before: r.pic, after: p.to, note: note || `PIC request by ${p.by}` });
        if (approve) {
          r.pic = p.to;
          if (p.remember) rememberPic([r], p.to);
        }
        r.pendingPic = null;
      }
    } else if (kind === 'row') {
      const rows = keys.map(byId).filter((r): r is Row => !!r && r.status === 'pending');
      ids = rows.map((r) => r.id);
      snapshot(`${approve ? 'Approve' : 'Reject'} added row`, ids);
      for (const r of rows) {
        r.status = approve ? 'active' : 'rejected';
        log({ rowId: r.id, type: approve ? 'APPROVE' : 'REJECT', field: 'row', before: 'pending', after: r.status, note });
      }
    } else if (kind === 'sap') {
      const rows = keys.map(byId).filter((r): r is Row => !!r && r.verifySap);
      ids = rows.map((r) => r.id);
      snapshot('Confirm SAP check', ids);
      for (const r of rows) {
        r.verifySap = false;
        log({ rowId: r.id, type: 'APPROVE', field: 'verifySap', before: 'to verify', after: 'verified in SAP', note });
      }
    } else if (kind === 'material') {
      const rows = state.rows.filter((r) => keys.includes(r.material) && r.masterStatus === 'unverified');
      ids = rows.map((r) => r.id);
      snapshot(`${approve ? 'Approve' : 'Keep'} new item`, ids);
      if (approve) {
        for (const code of keys) {
          const first = rows.find((r) => r.material === code);
          if (!first) continue;
          rows.filter((r) => r.material === code).forEach((r) => {
            r.masterStatus = 'verified';
          });
          const m: Material = { ...masters.pickMaterial(first, `Approved by ${state.user.name}`), masterStatus: 'verified' };
          state.masterAdds.materials = state.masterAdds.materials.filter((x) => x.code !== code).concat([m]);
          log({ rowId: first.id, type: 'MASTER_ADD', field: 'material', before: 'unverified', after: code, note });
        }
      }
    }
    rebuildDerived();
    touch(ids, 'review');
    return { count: ids.length };
  }

  /** Replace a temporary code (NEW-0001) with the real material code on every row that uses it. */
  function mapTempCode(tempCode: string, realCode: string, attrs: Partial<Row> = {}) {
    if (!rules.isAdmin(state.user)) fail('Only an admin can map temporary codes.');
    realCode = (realCode || '').trim().toUpperCase();
    if (!realCode) fail('Enter the real material code.');
    const rows = state.rows.filter((r) => r.material === tempCode && r.status !== 'rejected');
    if (!rows.length) fail(`No rows use ${tempCode}.`);
    snapshot(`Map ${tempCode} → ${realCode}`, rows.map((r) => r.id));
    const master = state.masters!.materials.get(realCode);
    for (const r of rows) {
      const conflict = findDuplicate({ ...r, material: realCode });
      if (conflict && conflict.id !== r.id) {
        fail(`${realCode} already exists for ${r.custCode} / ${r.priority}. Merge the quantities into that row instead.`);
      }
      log({ rowId: r.id, type: 'CODE_MAP', field: 'material', before: tempCode, after: realCode, note: master ? 'Attributes taken from master' : 'Attributes kept as entered' });
      r.material = realCode;
      Object.assign(
        r,
        master ? { desc: master.desc, nw: master.nw, pack: master.pack, bu: master.bu, species: master.species, style: master.style, pkg: master.pkg } : {},
        attrs
      );
      r.masterStatus = master ? 'verified' : 'unverified';
      if (r.oilSource !== 'manual') r.oilSource = '';
    }
    rebuildDerived();
    touch(rows.map((r) => r.id), 'map');
    return { count: rows.length, foundInMaster: !!master };
  }

  function importOfficialOil(map: Map<string, string>) {
    state.officialOil = map;
    state.rows.forEach((r) => {
      if (r.oilSource !== 'file' && r.oilSource !== 'manual') r.oilSource = '';
    });
    rebuildDerived();
    bus.emit('change', { kind: 'masters', ids: [] });
  }

  function importMasterFile({ materials: newMaterials = [], picOverrides = {}, pics = [] }: Partial<MasterAdds>) {
    if (!rules.isAdmin(state.user)) fail('Only an admin can import master data.');
    const byCode = new Map(state.masterAdds.materials.map((m) => [m.code, m]));
    newMaterials.forEach((m) => byCode.set(m.code, { ...m, masterStatus: 'verified', source: m.source || 'Imported master' }));
    state.masterAdds.materials = [...byCode.values()];
    Object.assign(state.masterAdds.picOverrides, picOverrides);
    state.masterAdds.pics = [...new Set(state.masterAdds.pics.concat(pics))].sort((a, b) => a.localeCompare(b));
    rebuildDerived();
    bus.emit('change', { kind: 'masters', ids: [] });
  }

  function setUser(user: User) {
    state.user = { ...user };
    bus.emit('user', state.user);
  }

  function undo(): string | null {
    const s = undoStack.pop();
    if (!s) return null;
    for (const [id, before] of s.rows) {
      const i = state.rows.findIndex((r) => r.id === id);
      if (before == null) {
        if (i >= 0) state.rows.splice(i, 1);
        dirty.rows.delete(id);
        // The row may already have been synced to a remote provider — mark it for deletion there too.
        dirty.deleted.add(id);
        continue;
      } else if (i >= 0) state.rows[i] = before;
      else state.rows.push(before);
      dirty.rows.add(id);
    }
    const removed = state.log.splice(s.logLen);
    const removedIds = new Set(removed.map((e) => e.id));
    dirty.log = dirty.log.filter((e) => !removedIds.has(e.id));
    state.masterAdds = s.masterAdds;
    state.seq = s.seq;
    reindex();
    rebuildDerived();
    bus.emit('change', { kind: 'undo', ids: s.rows.map((x) => x[0]) });
    return s.label;
  }

  function changeSummary() {
    const out = new Map<string, { types: Set<string>; by: string; at: string }>();
    for (const e of state.log) {
      if (!e.rowId) continue;
      if (!out.has(e.rowId)) out.set(e.rowId, { types: new Set(), by: '', at: '' });
      const s = out.get(e.rowId)!;
      s.types.add(e.type);
      s.by = e.by;
      s.at = e.at;
    }
    return out;
  }

  const changeTypeLabel = (row: Row, s: { types: Set<string> } | undefined): string => {
    const t: string[] = [];
    if (row.origin === 'added') t.push(row.masterStatus === 'verified' ? 'Added' : 'New item');
    if (s && (s.types.has('PIC_CHANGE') || s.types.has('PIC_AUTO') || (s.types.has('APPROVE') && s.types.has('PIC_REQUEST')))) t.push('PIC changed');
    if (row.pendingPic) t.push('PIC change pending');
    if (s && s.types.has('QTY')) t.push('Edited');
    if (s && s.types.has('CODE_MAP')) t.push('Code mapped');
    return t.join(', ');
  };

  function serialize() {
    return {
      schema: 2,
      savedAt: nowIso(),
      meta: state.meta,
      rows: state.rows,
      log: state.log,
      masterAdds: state.masterAdds,
      officialOil: [...state.officialOil.entries()],
      seq: state.seq,
    };
  }

  function hydrate(obj: ReturnType<typeof serialize> | null | undefined): boolean {
    if (!obj || obj.schema !== 2) return false;
    state.meta = obj.meta;
    state.rows = obj.rows;
    state.log = obj.log || [];
    state.masterAdds = obj.masterAdds || { materials: [], picOverrides: {}, pics: [] };
    state.officialOil = new Map(obj.officialOil || []);
    state.seq = obj.seq || { temp: 0, added: 0 };
    reindex();
    rebuildDerived();
    undoStack.length = 0;
    bus.emit('loaded', { rows: state.rows.length, restored: true });
    return true;
  }

  /**
   * Put rows received from SharePoint into the workspace. The caller has already merged
   * them with any local edits; `dirty` says whether the result still has to be saved.
   */
  function applyRemote(changes: Array<{ row: Row; dirty: boolean }>) {
    if (!changes.length) return;
    const ids = new Set(changes.map((c) => c.row.id));
    const at = new Map(state.rows.map((r, i) => [r.id, i]));
    for (const { row, dirty: unsaved } of changes) {
      const i = at.get(row.id);
      if (i != null) state.rows[i] = row;
      else {
        at.set(row.id, state.rows.length);
        state.rows.push(row);
      }
      if (unsaved) dirty.rows.add(row.id);
      else dirty.rows.delete(row.id);
    }
    // An undo step holds whole rows, so replaying one from before this point would wipe out
    // the other person's change. Drop those steps (and older ones, to keep the log in step).
    for (let i = undoStack.length - 1; i >= 0; i--) {
      if (undoStack[i].rows.some(([id]) => ids.has(id))) {
        undoStack.splice(0, i + 1);
        break;
      }
    }
    reindex();
    rebuildDerived();
    bus.emit('change', { kind: 'remote', ids: [...ids] });
  }

  function takeDirty() {
    const out = { rows: [...dirty.rows].map(byId).filter((r): r is Row => !!r), log: dirty.log.slice(), deleted: [...dirty.deleted] };
    dirty.rows.clear();
    dirty.log = [];
    dirty.deleted.clear();
    return out;
  }

  function restoreDirty(d: ReturnType<typeof takeDirty>) {
    d.rows.forEach((r) => dirty.rows.add(r.id));
    dirty.log = d.log.concat(dirty.log);
    d.deleted.forEach((x) => dirty.deleted.add(x));
  }

  const isDirty = (id: string) => dirty.rows.has(id);
  const hasDirty = () => dirty.rows.size > 0 || dirty.log.length > 0 || dirty.deleted.size > 0;

  return {
    state,
    on: bus.on,
    byId,
    loadDatasets,
    setQty,
    reassignPic,
    addRows,
    findDuplicate,
    nextTempCode,
    review,
    mapTempCode,
    importOfficialOil,
    importMasterFile,
    setUser,
    undo,
    canUndo: () => undoStack.length > 0,
    changeSummary,
    changeTypeLabel,
    serialize,
    hydrate,
    applyRemote,
    isDirty,
    log,
    takeDirty,
    restoreDirty,
    hasDirty,
  };
}

export type Store = ReturnType<typeof createStore>;
