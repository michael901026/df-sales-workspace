/**
 * SharePoint/Microsoft Graph data backend. Reads and writes the 6 lists
 * described in CLAUDE.md / reference/docs/DF_Workspace_v2_Setup_Guide.docx §6,
 * through the signed-in user's own Graph permissions (no app-only access, no
 * secrets). Field names below must match scripts/create-lists.ps1 exactly.
 *
 * STATUS: tested against a simulated SharePoint (tests/graph-mock/), NOT yet
 * against a real Thai Union tenant. Run the steps in SETUP_FOR_MICHAEL.md §7
 * before trusting it with real data.
 *
 * Two rules everything here follows:
 *  - An edit stays marked unsaved until SharePoint confirms that exact edit.
 *  - A row someone else changed is never overwritten without the user choosing to.
 */
import { store } from '../store';
import { config } from '../../logic/config';
import * as rules from '../../logic/rules';
import { mergeRow, sameRow, type Side } from '../../logic/merge';
import { clone } from '../../logic/util';
import { getToken } from '../../auth/msal';
import type { Dataset, LogEntry, Material, PendingPic, Row, User } from '../../logic/types';
import type { Provider, PublishProgress, RowConflict } from './types';

const GRAPH = 'https://graph.microsoft.com/v1.0';
/** Not M01…: SharePoint takes that for a cell address and stores the column as _x004d_01. */
const M = (i: number) => 'Month' + String(i + 1).padStart(2, '0');
const MAX_RETRIES = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Graph says how long to wait; if it doesn't, back off 2s, 4s, 8s… */
const waitMs = (retryAfter: string | null | undefined, attempt: number) => {
  const s = Number(retryAfter);
  return retryAfter && Number.isFinite(s) ? s * 1000 : 2000 * 2 ** attempt;
};
/** Quote a value for an OData $filter. */
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

// --- Graph fetch helpers ----------------------------------------------------

class GraphError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function explain(status: number, body: any): string {
  if (status === 401) return 'Your sign-in has expired. Reload the page to sign in again.';
  if (status === 403) return 'SharePoint refused: your account does not have permission for this.';
  if (status === 404) return 'The item no longer exists in SharePoint.';
  if (status === 429 || status === 503) return 'SharePoint is busy.';
  return `SharePoint error ${status}${body?.error?.message ? `: ${body.error.message}` : ''}`;
}

async function g(path: string, init: RequestInit = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const token = await getToken();
    const res = await fetch(path.startsWith('http') ? path : `${GRAPH}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    }).catch(() => {
      throw new Error('No connection to SharePoint.');
    });
    if ((res.status === 429 || res.status === 503) && attempt < MAX_RETRIES) {
      await sleep(waitMs(res.headers.get('Retry-After'), attempt));
      continue;
    }
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw new GraphError(res.status, explain(res.status, body));
    return body;
  }
}

async function readAll(path: string): Promise<any[]> {
  let url = path;
  const out: any[] = [];
  while (url) {
    const json = await g(url);
    out.push(...(json.value || []));
    url = json['@odata.nextLink'] || '';
  }
  return out;
}

interface BatchReq {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Called as soon as SharePoint has answered this request, whether it worked or not. */
  done: (status: number, body: any) => void;
}

/**
 * Send requests 20 at a time. A batch answers 200 even when requests inside it failed, so
 * every request gets its own answer. If the connection drops, this throws, and requests
 * whose `done` was never called have an unknown outcome.
 */
async function batch(requests: BatchReq[], afterChunk?: () => void): Promise<void> {
  for (let i = 0; i < requests.length; i += config.sharepoint.batchSize) {
    let todo = requests.slice(i, i + config.sharepoint.batchSize);
    for (let attempt = 0; todo.length; attempt++) {
      const json = await g('/$batch', {
        method: 'POST',
        body: JSON.stringify({
          requests: todo.map((r, k) => ({
            id: String(k),
            method: r.method,
            url: r.url,
            // Graph rejects a request with a body but no Content-Type of its own.
            headers: { ...(r.body ? { 'Content-Type': 'application/json' } : {}), ...r.headers },
            ...(r.body ? { body: r.body } : {}),
          })),
        }),
      });
      const answers = new Map<string, any>((json.responses || []).map((r: any) => [String(r.id), r]));
      const again: BatchReq[] = [];
      let wait = 0;
      todo.forEach((r, k) => {
        const a = answers.get(String(k));
        const status = a?.status ?? 504;
        if ((status === 429 || status === 503) && attempt < MAX_RETRIES) {
          again.push(r);
          wait = Math.max(wait, waitMs(a.headers?.['Retry-After'] ?? a.headers?.['retry-after'], attempt));
        } else r.done(status, a?.body);
      });
      todo = again;
      if (todo.length) await sleep(wait);
    }
    afterChunk?.();
  }
}

const isOk = (status: number) => status >= 200 && status < 300;

// --- site / list id resolution (cached for the session) -------------------

type ListKey = keyof typeof config.sharepoint.lists;
let siteId = '';
let listIds: Record<ListKey, string> | null = null;

async function resolveIds(): Promise<void> {
  if (listIds) return;
  const sitePath = config.sharepoint.sitePath.replace(/\/+$/, '');
  try {
    siteId = (await g(`/sites/${config.sharepoint.siteHost}:${sitePath}`)).id;
  } catch (e) {
    const status = e instanceof GraphError ? e.status : 0;
    if (status === 403) throw new Error('No access to DF data. Ask the admin to give your account access to the SharePoint site.');
    if (status === 404) throw new Error('Could not find the SharePoint site. Check siteUrl in public/config.json.');
    throw e;
  }
  const byName = new Map((await readAll(`/sites/${siteId}/lists?$select=id,displayName`)).map((l) => [l.displayName, l.id]));
  const names = config.sharepoint.lists;
  const missing = Object.values(names).filter((n) => !byName.has(n));
  if (missing.length) throw new Error(`Missing SharePoint list(s): ${missing.join(', ')}. Run scripts/create-lists.ps1 first.`);
  listIds = Object.fromEntries(Object.entries(names).map(([key, n]) => [key, byName.get(n)!])) as Record<ListKey, string>;
}

const itemsUrl = (list: ListKey) => `/sites/${siteId}/lists/${listIds![list]}/items`;
/** Column filters must be written fields/<Column>; without the prefix Graph rejects the query. */
const query = (list: ListKey, filter = '') =>
  `${itemsUrl(list)}?$expand=fields&$top=500${filter ? `&$filter=${encodeURIComponent(filter)}` : ''}`;

// --- field mapping: Row <-> DF_Rows list item fields -----------------------

function roundKey(round: string, region: string, year: number): string {
  return `${round}|${region}|${year}`;
}

function toFields(r: Row): Record<string, unknown> {
  const f: Record<string, unknown> = {
    Title: r.id,
    RowId: r.id,
    Round: r.round,
    RoundKey: roundKey(r.round, r.region, r.year),
    Region: r.region,
    Year: r.year,
    Priority: r.priority,
    PIC: r.pic,
    Zone: r.zone,
    Destination: r.dest,
    Factory: r.factory,
    CustomerCode: r.custCode,
    Buyer: r.buyer,
    ShipToCode: r.shipToCode,
    ShipTo: r.shipTo,
    Material: r.material,
    Description: r.desc,
    NW: r.nw,
    Pack: r.pack,
    BU: r.bu,
    Species: r.species,
    Style: r.style,
    Pkg: r.pkg,
    OilDigit: r.oilDigit,
    OilType: r.oilType,
    OilSource: r.oilSource,
    Origin: r.origin,
    RowStatus: r.status,
    MasterStatus: r.masterStatus,
    NativeUom: r.nativeUom,
    SourceSheet: r.sheet,
    SourceRow: r.srcRow,
    CreatedByName: r.createdBy || '',
    VerifySAP: !!r.verifySap,
    PendingPicJSON: r.pendingPic ? JSON.stringify(r.pendingPic) : '',
    BaseJSON: JSON.stringify({ base: r.base, baseNative: r.baseNative, yieldLoin: r.yieldLoin, fishLoin: r.fishLoin }),
    Note: r.note || '',
  };
  for (let i = 0; i < 12; i++) f[M(i)] = r.qty[i] || 0;
  return f;
}

function fromItem(fields: Record<string, any>): Row {
  const qty = new Array(12).fill(0);
  for (let i = 0; i < 12; i++) qty[i] = Number(fields[M(i)]) || 0;
  let pendingPic: PendingPic | null = null;
  try {
    pendingPic = fields.PendingPicJSON ? JSON.parse(fields.PendingPicJSON) : null;
  } catch {
    pendingPic = null;
  }
  let base: number[] | null = null;
  let baseNative: (number | null)[] | null = null;
  let yieldLoin: number | null | undefined;
  let fishLoin: string | undefined;
  try {
    const b = fields.BaseJSON ? JSON.parse(fields.BaseJSON) : null;
    if (b) {
      base = b.base ?? null;
      baseNative = b.baseNative ?? null;
      yieldLoin = b.yieldLoin ?? undefined;
      fishLoin = b.fishLoin ?? undefined;
    }
  } catch {
    /* leave defaults */
  }
  return {
    id: fields.RowId || fields.Title,
    round: fields.Round || '',
    region: fields.Region || '',
    year: Number(fields.Year) || 0,
    sheet: fields.SourceSheet || '',
    srcRow: fields.SourceRow ?? null,
    nativeUom: (fields.NativeUom as Row['nativeUom']) || 'tons',
    pic: fields.PIC || '',
    priority: fields.Priority || '',
    zone: fields.Zone || '',
    dest: fields.Destination || '',
    factory: fields.Factory || '',
    custCode: fields.CustomerCode || '',
    buyer: fields.Buyer || '',
    shipToCode: fields.ShipToCode || '',
    shipTo: fields.ShipTo || '',
    material: fields.Material || '',
    desc: fields.Description || '',
    nw: fields.NW ?? null,
    pack: fields.Pack ?? null,
    bu: fields.BU || '',
    species: fields.Species || 'N/A',
    style: fields.Style || 'N/A',
    pkg: fields.Pkg || 'N/A',
    oilDigit: fields.OilDigit || '',
    oilType: fields.OilType || '',
    oilSource: (fields.OilSource as Row['oilSource']) || '',
    yieldLoin,
    fishLoin,
    origin: (fields.Origin as Row['origin']) || 'file',
    status: (fields.RowStatus as Row['status']) || 'active',
    masterStatus: (fields.MasterStatus as Row['masterStatus']) || 'verified',
    pendingPic,
    verifySap: !!fields.VerifySAP,
    qty,
    base,
    baseNative,
    createdBy: fields.CreatedByName || '',
    note: fields.Note || '',
  };
}

function logFields(e: LogEntry, round: string): Record<string, unknown> {
  return {
    Title: e.id,
    RowId: e.rowId,
    ChangeType: e.type,
    Field: e.field,
    Before: e.before == null ? '' : String(e.before) + (e.uom ? ` (${e.uom})` : ''),
    After: e.after == null ? '' : String(e.after),
    ChangedBy: e.by,
    ChangedAt: e.at,
    Round: round,
    Note: e.note || '',
  };
}

// --- session state -----------------------------------------------------------

/** What SharePoint last told us about each row: its item, version tag, and content. */
interface Synced {
  itemId: string;
  etag: string;
  base: Row;
}
interface Held {
  itemId: string;
  etag: string;
  theirs: Row;
  view: RowConflict;
}
interface PublishJob {
  round: string;
  keys: string[];
  remaining: Set<string>;
  total: number;
  /** PIC rules applied while loading; logged once the round is live. */
  log: LogEntry[];
}

const synced = new Map<string, Synced>();
const held = new Map<string, Held>();
/** Items we tried to create without hearing back. They may or may not exist. */
const unsureRows = new Map<string, Row>();
const unsureLogs = new Set<string>();
let currentRound = '';
let currentKeys: string[] = [];
/** Newest change seen, in SharePoint's own clock (this PC's clock may be off). */
let lastSeen = '';
let job: PublishJob | null = null;
const listeners = new Set<() => void>();
const conflictsChanged = () => listeners.forEach((fn) => fn());

/** Loading, saving, publishing and polling take turns, so they never see each other half-done. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

function noteSeen(item: any) {
  if (item.lastModifiedDateTime && item.lastModifiedDateTime > lastSeen) lastSeen = item.lastModifiedDateTime;
}

async function readRowItems(key: string, since = ''): Promise<any[]> {
  const items = await readAll(query('rows', `fields/RoundKey eq ${q(key)}${since ? ` and fields/Modified ge ${q(since)}` : ''}`));
  items.forEach(noteSeen);
  return items;
}

/**
 * Take in the version of a row now in SharePoint. If this user has unsaved edits on it, merge
 * the two; anything both sides changed is held until the user chooses.
 */
function absorb(items: any[], unsaved: (id: string) => boolean) {
  const changes: Array<{ row: Row; dirty: boolean }> = [];
  let conflictChange = false;
  for (const item of items) {
    const theirs = fromItem(item.fields);
    const known = synced.get(theirs.id);
    if (known && known.itemId === item.id && known.etag === item.eTag) continue;
    const mine = store.byId(theirs.id);
    const base = known?.base ?? unsureRows.get(theirs.id);
    if (mine && base && unsaved(theirs.id)) {
      const m = mergeRow(base, mine, theirs);
      if (m.conflicts.length) {
        const by = item.lastModifiedBy?.user?.displayName || '';
        held.set(theirs.id, { itemId: item.id, etag: item.eTag, theirs, view: { id: theirs.id, by, items: m.conflicts } });
        conflictChange = true;
        // Keep the old version tag: until the user chooses, a save of this row must not go through.
        if (!known) synced.set(theirs.id, { itemId: item.id, etag: '"unresolved"', base });
        continue;
      }
      changes.push({ row: m.row, dirty: m.differsFromTheirs });
    } else changes.push({ row: theirs, dirty: false });
    conflictChange = held.delete(theirs.id) || conflictChange;
    synced.set(theirs.id, { itemId: item.id, etag: item.eTag, base: clone(theirs) });
  }
  store.applyRemote(changes);
  if (conflictChange) conflictsChanged();
}

/** Finish a held row once nothing in it is in dispute any more. */
function settle(id: string, choices: Record<string, Side> = {}): boolean {
  const h = held.get(id);
  const known = synced.get(id);
  const mine = store.byId(id);
  if (!h || !known || !mine) return true;
  const m = mergeRow(known.base, mine, h.theirs, choices);
  if (m.conflicts.length) {
    h.view = { ...h.view, items: m.conflicts };
    return false;
  }
  for (const c of h.view.items) {
    const side = choices[c.key];
    if (!side) continue;
    const kept = side === 'mine' ? c.mine : c.theirs;
    const dropped = side === 'mine' ? c.theirs : c.mine;
    const who = h.view.by || 'another user';
    store.log({ rowId: id, type: 'CONFLICT', field: c.label, before: dropped, after: kept, note: side === 'mine' ? `Kept own value over ${who}'s` : `Took ${who}'s value` });
  }
  held.delete(id);
  synced.set(id, { itemId: h.itemId, etag: h.etag, base: clone(h.theirs) });
  store.applyRemote([{ row: m.row, dirty: m.differsFromTheirs }]);
  return true;
}

// --- settings and masters -----------------------------------------------------

const publishingKey = (round: string) => `Publishing:${round}`;

async function readSettings(): Promise<Map<string, { id: string; value: string }>> {
  return new Map((await readAll(query('settings'))).map((it) => [it.fields.Title, { id: it.id, value: it.fields.Value ?? '' }]));
}

async function writeSettings(values: Array<[string, string]>) {
  const existing = await readSettings();
  // One at a time and in order: CurrentRound must be the last thing to change.
  for (const [key, value] of values) {
    const it = existing.get(key);
    if (it) await g(`${itemsUrl('settings')}/${it.id}/fields`, { method: 'PATCH', body: JSON.stringify({ Value: value }) });
    else await g(itemsUrl('settings'), { method: 'POST', body: JSON.stringify({ fields: { Title: key, Value: value } }) });
  }
}

function parseKeys(value: string | undefined): string[] {
  try {
    const keys = JSON.parse(value || '[]');
    return Array.isArray(keys) ? keys : [];
  } catch {
    return [];
  }
}

const OIL_KEY = 'OfficialOil';
type MasterList = 'materials' | 'picOverrides';
/** Title -> item id and content as last written, so only real changes are sent. */
const savedMasters: Record<MasterList, Map<string, { id: string; json: string }>> = { materials: new Map(), picOverrides: new Map() };
let savedOil = '[]';
let mastersUnsure = false;

function materialFields(m: Material) {
  return {
    Description: m.desc || '', NW: m.nw ?? null, Pack: m.pack ?? null, BU: m.bu || '', Species: m.species || 'N/A', Style: m.style || 'N/A',
    Pkg: m.pkg || 'N/A', OilType: m.oilType || '', OilDigit: m.oilDigit || '', Source: m.source || '',
  };
}

function toMaterial(f: Record<string, any>): Material {
  return {
    code: f.Title, desc: f.Description || '', nw: f.NW ?? null, pack: f.Pack ?? null, bu: f.BU || '', species: f.Species || 'N/A',
    style: f.Style || 'N/A', pkg: f.Pkg || 'N/A', oilType: f.OilType || '', oilDigit: f.OilDigit || '', masterStatus: 'verified', source: f.Source || '',
  };
}

async function readMasters() {
  const [materialItems, picItems] = await Promise.all([readAll(query('materials')), readAll(query('picOverrides'))]);
  const materials = materialItems.map((it) => toMaterial(it.fields));
  const picOverrides: Record<string, string> = {};
  for (const it of picItems) picOverrides[it.fields.Title] = it.fields.PIC || '';
  savedMasters.materials = new Map(materialItems.map((it, i) => [it.fields.Title, { id: it.id, json: JSON.stringify(materialFields(materials[i])) }]));
  savedMasters.picOverrides = new Map(picItems.map((it) => [it.fields.Title, { id: it.id, json: JSON.stringify({ PIC: it.fields.PIC || '' }) }]));
  mastersUnsure = false;
  return { materials, picOverrides };
}

/** Approved materials, remembered PIC rules and the official oil map. Only admins may write these lists. */
async function saveMasters(errors: Set<string>) {
  if (!rules.isAdmin(store.state.user)) return;
  if (mastersUnsure) await readMasters();
  const adds = store.state.masterAdds;
  const wanted: Array<[MasterList, string, Record<string, unknown>]> = [
    ...adds.materials.map((m): [MasterList, string, Record<string, unknown>] => ['materials', m.code, materialFields(m)]),
    ...Object.entries(adds.picOverrides).map(([cust, pic]): [MasterList, string, Record<string, unknown>] => ['picOverrides', cust, { PIC: pic }]),
  ];
  const requests: BatchReq[] = [];
  for (const [list, title, fields] of wanted) {
    const json = JSON.stringify(fields);
    const old = savedMasters[list].get(title);
    if (old?.json === json) continue;
    requests.push({
      method: old ? 'PATCH' : 'POST',
      url: old ? `${itemsUrl(list)}/${old.id}/fields` : itemsUrl(list),
      body: old ? fields : { fields: { Title: title, ...fields } },
      done: (status, body) => {
        if (isOk(status)) savedMasters[list].set(title, { id: old?.id ?? body.id, json });
        else errors.add(explain(status, body));
      },
    });
  }
  if (requests.length) {
    mastersUnsure = true; // if the connection drops, re-read before creating anything twice
    await batch(requests);
    mastersUnsure = false;
  }
  const oil = JSON.stringify([...store.state.officialOil.entries()]);
  if (oil !== savedOil) {
    await writeSettings([[OIL_KEY, oil]]);
    savedOil = oil;
  }
}

// --- saving -------------------------------------------------------------------

/** Find out whether items we lost contact over were created after all. */
async function checkUnsure(logs: Map<string, LogEntry>) {
  const found: any[] = [];
  const errors = new Set<string>();
  const lookup = (list: ListKey, column: string, id: string, then: (items: any[]) => void): BatchReq => ({
    method: 'GET',
    url: query(list, `fields/${column} eq ${q(id)}`),
    done: (status, body) => (isOk(status) ? then(body.value || []) : errors.add(explain(status, body))),
  });
  await batch([
    ...[...unsureRows.keys()].map((id) => lookup('rows', 'RowId', id, (items) => (items.length ? found.push(items[0]) : unsureRows.delete(id)))),
    ...[...unsureLogs].map((id) =>
      lookup('changeLog', 'Title', id, (items) => {
        if (items.length) logs.delete(id);
        unsureLogs.delete(id);
      })
    ),
  ]);
  if (errors.size) throw new Error([...errors].join(' '));
  // A row the user has since undone only needs its item id, so that it can be deleted.
  for (const it of found) {
    const row = fromItem(it.fields);
    if (!store.byId(row.id)) synced.set(row.id, { itemId: it.id, etag: it.eTag, base: row });
  }
  absorb(found.filter((it) => store.byId(fromItem(it.fields).id)), () => true);
  found.forEach((it) => unsureRows.delete(fromItem(it.fields).id));
}

/** One round of saving. Returns true if rows were merged with someone's change and must be sent again. */
async function saveOnce(): Promise<boolean> {
  if (job) return false; // the round is still being uploaded; edits wait until it is live
  for (const id of [...held.keys()]) if (settle(id)) conflictsChanged();

  const dirty = store.takeDirty();
  const rows = new Map(dirty.rows.map((r) => [r.id, r]));
  const logs = new Map(dirty.log.map((e) => [e.id, e]));
  const deleted = new Set(dirty.deleted);
  const errors = new Set<string>();
  const stale: string[] = [];
  try {
    if (unsureRows.size || unsureLogs.size) await checkUnsure(logs);

    const requests: BatchReq[] = [];
    for (const id of rows.keys()) {
      const row = store.byId(id);
      if (!row || held.has(id)) continue;
      const sent = clone(row); // the user may keep typing while this is on its way
      const known = synced.get(id);
      if (known && !known.etag) stale.push(id); // version unknown: read it before writing
      else if (known) {
        requests.push({
          method: 'PATCH',
          url: `${itemsUrl('rows')}/${known.itemId}/fields`,
          headers: { 'If-Match': known.etag },
          body: toFields(sent),
          done: (status, body) => {
            if (isOk(status)) {
              rows.delete(id);
              const etag = body?.['@odata.etag'];
              synced.set(id, { itemId: known.itemId, etag: etag || '', base: sent });
              if (!etag) stale.push(id); // no version tag in the answer: read it back
            } else if (status === 412) stale.push(id);
            else errors.add(explain(status, body));
          },
        });
      } else {
        unsureRows.set(id, sent);
        requests.push({
          method: 'POST',
          url: itemsUrl('rows'),
          body: { fields: toFields(sent) },
          done: (status, body) => {
            if (isOk(status)) {
              rows.delete(id);
              synced.set(id, { itemId: body.id, etag: body.eTag || body['@odata.etag'] || '', base: sent });
            } else errors.add(explain(status, body));
            if (status < 500) unsureRows.delete(id);
          },
        });
      }
    }
    for (const id of deleted) {
      const known = synced.get(id);
      if (!known) {
        deleted.delete(id); // never reached SharePoint
        continue;
      }
      requests.push({
        method: 'DELETE',
        url: `${itemsUrl('rows')}/${known.itemId}`,
        done: (status, body) => {
          if (isOk(status) || status === 404) {
            deleted.delete(id);
            synced.delete(id);
            if (held.delete(id)) conflictsChanged();
          } else errors.add(explain(status, body));
        },
      });
    }
    await batch(requests);

    if (stale.length) {
      const items: any[] = [];
      await batch(
        stale.map((id) => ({
          method: 'GET',
          url: `${itemsUrl('rows')}/${synced.get(id)!.itemId}?$expand=fields`,
          done: (status, body) => (isOk(status) ? items.push(body) : errors.add(explain(status, body))),
        }))
      );
      absorb(items, (id) => rows.has(id) || store.isDirty(id));
    }

    // A log entry goes out only once the change it describes is saved.
    const entries = [...logs.values()].filter((e) => !rows.has(e.rowId) && !held.has(e.rowId));
    await batch(
      entries.map((e) => {
        unsureLogs.add(e.id);
        return {
          method: 'POST' as const,
          url: itemsUrl('changeLog'),
          body: { fields: logFields(e, currentRound) },
          done: (status: number, body: any) => {
            if (isOk(status)) logs.delete(e.id);
            else errors.add(explain(status, body));
            if (status < 500) unsureLogs.delete(e.id);
          },
        };
      })
    );
    await saveMasters(errors);
  } finally {
    // Whatever SharePoint did not confirm is still unsaved. A merged row that ended up
    // identical to SharePoint's version has nothing left to send.
    const left = [...rows.keys()].map((id) => store.byId(id)).filter((r): r is Row => {
      if (!r) return false;
      const known = synced.get(r.id);
      return held.has(r.id) || !known || !sameRow(r, known.base);
    });
    store.restoreDirty({ rows: left, log: [...logs.values()], deleted: [...deleted] });
  }
  if (errors.size) throw new Error([...errors].join(' '));
  return [...rows.keys()].some((id) => !held.has(id));
}

async function saveAll() {
  for (let i = 0; i < 5; i++) if (!(await saveOnce())) return;
}

const progress = (j: PublishJob): PublishProgress => ({ round: j.round, done: j.total - j.remaining.size, total: j.total });
const requireAdmin = () => {
  if (!rules.isAdmin(store.state.user)) throw new Error('Only an admin can publish a new DF round.');
};

// --- the provider -----------------------------------------------------------

export const sharepointProvider: Provider = {
  name: 'sharepoint',
  label: 'SharePoint',

  async init() {
    let me: any;
    let users: any[];
    try {
      await resolveIds();
      me = await g('/me?$select=mail,userPrincipalName,displayName');
      users = await readAll(query('users'));
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
    const addresses = [me.mail, me.userPrincipalName].filter(Boolean).map((a: string) => a.toLowerCase());
    const match = users.find((u) => addresses.includes(String(u.fields.Title || '').trim().toLowerCase()));
    if (!match) {
      return { ok: false, reason: `${addresses[0]} is not set up in DF_Users yet. Ask the admin to add you (email, PIC name, role).` };
    }
    const role = String(match.fields.Role || '').trim().toLowerCase();
    const name = match.fields.PICName || match.fields.DisplayName || me.displayName || addresses[0];
    return { ok: true, user: { name, role: (role === 'admin' || role === 'sales' ? role : 'viewer') as User['role'] } };
  },

  load: () =>
    inTurn(async () => {
      sharepointProvider.clear();
      await resolveIds();
      const settings = await readSettings();
      currentRound = settings.get('CurrentRound')?.value || '';
      currentKeys = currentRound ? parseKeys(settings.get('CurrentKeys')?.value) : [];
      savedOil = settings.get(OIL_KEY)?.value || '[]';

      const [rowItems, logItems, masters] = await Promise.all([
        Promise.all(currentKeys.map((k) => readRowItems(k))),
        currentRound ? readAll(query('changeLog', `fields/Round eq ${q(currentRound)}`)) : [],
        readMasters(),
      ]);
      const rows: Row[] = [];
      for (const it of rowItems.flat()) {
        const row = fromItem(it.fields);
        if (synced.has(row.id)) continue;
        synced.set(row.id, { itemId: it.id, etag: it.eTag, base: clone(row) });
        rows.push(row);
      }
      const log: LogEntry[] = logItems
        .map((it) => ({
          id: it.fields.Title,
          at: it.fields.ChangedAt,
          by: it.fields.ChangedBy,
          rowId: it.fields.RowId || '',
          type: it.fields.ChangeType,
          field: it.fields.Field || '',
          before: it.fields.Before,
          after: it.fields.After,
          note: it.fields.Note || '',
        }))
        .sort((a, b) => String(a.at).localeCompare(String(b.at)));

      const tempPrefix = config.rules.tempCodePrefix;
      const tempNums = [...rows.map((r) => r.material), ...masters.materials.map((m) => m.code)]
        .filter((c) => c.startsWith(tempPrefix))
        .map((c) => Number(c.slice(tempPrefix.length)) || 0);
      let officialOil: Array<[string, string]> = [];
      try {
        officialOil = JSON.parse(savedOil);
      } catch {
        /* unreadable: classify without the official map */
      }

      const now = new Date().toISOString();
      store.hydrate({
        schema: 2,
        savedAt: now,
        meta: { round: currentRound, files: [], loadedAt: now, loadedBy: store.state.user.name },
        rows,
        log,
        masterAdds: { ...masters, pics: [] },
        officialOil,
        seq: { temp: Math.max(0, ...tempNums), added: rows.filter((r) => r.origin === 'added').length },
      });
    }),

  save: () => inTurn(saveAll),

  checkPublish: (datasets: Dataset[]) =>
    inTurn(async () => {
      requireAdmin();
      if (job) throw new Error(`The upload of ${job.round} is not finished. Resume it first.`);
      await saveAll();
      if (store.hasDirty()) throw new Error('Some of your edits are not saved yet. Settle them before loading a new round.');

      const rows = new Map(datasets.flatMap((d) => d.rows).map((r) => [r.id, r]));
      const settings = await readSettings();
      for (const { round, region, year } of datasets) {
        const key = roundKey(round, region, year);
        const items = await readAll(query('rows', `fields/RoundKey eq ${q(key)}`));
        if (!items.length) continue;
        const interrupted = parseKeys(settings.get(publishingKey(datasets[0].round))?.value).includes(key);
        if (!interrupted) throw new Error(`${key} already exists in SharePoint (${items.length} rows). Archive or remove the old round's rows first.`);
        // Part of this round is already there. Only carry on if it came from the same files.
        const same = items.every((it) => {
          const theirs = fromItem(it.fields);
          const mine = rows.get(theirs.id);
          return mine && mine.material === theirs.material && mine.qty.every((v, m) => Math.abs((v || 0) - theirs.qty[m]) < 1e-6);
        });
        if (!same) throw new Error(`An earlier upload of ${key} was interrupted, and its rows don't match these files. Use the same files, or remove those rows from DF_Rows first.`);
      }
    }),

  publishRound: async (onProgress) => {
    requireAdmin();
    if (!job) {
      // Runs straight away, not in turn: autosave must not also pick up these rows.
      const { log } = store.takeDirty();
      const rows = store.state.rows;
      job = {
        round: store.state.meta.round,
        keys: [...new Set(rows.map((r) => roundKey(r.round, r.region, r.year)))],
        remaining: new Set(rows.map((r) => r.id)),
        total: rows.length,
        log,
      };
      synced.clear();
      held.clear();
      unsureRows.clear();
      conflictsChanged();
    }
    const j = job;
    return inTurn(async () => {
      if (job !== j) return;
      const report = () => onProgress?.(progress(j));
      report();
      const marker = publishingKey(j.round);
      const earlier = parseKeys((await readSettings()).get(marker)?.value);
      await writeSettings([[marker, JSON.stringify([...new Set([...earlier, ...j.keys])])]]);

      // Rows that made it in an earlier attempt are kept, not sent twice.
      for (const key of j.keys.filter((k) => earlier.includes(k))) {
        for (const it of await readRowItems(key)) {
          const theirs = fromItem(it.fields);
          const mine = store.byId(theirs.id);
          if (!mine || !j.remaining.delete(theirs.id)) continue;
          synced.set(theirs.id, { itemId: it.id, etag: it.eTag, base: theirs });
          if (!sameRow(mine, theirs)) store.restoreDirty({ rows: [mine], log: [], deleted: [] });
        }
      }
      report();

      const errors = new Set<string>();
      const requests: BatchReq[] = [];
      for (const id of j.remaining) {
        const row = store.byId(id);
        if (!row) {
          j.remaining.delete(id);
          continue;
        }
        const sent = clone(row);
        requests.push({
          method: 'POST',
          url: itemsUrl('rows'),
          body: { fields: toFields(sent) },
          done: (status, body) => {
            if (!isOk(status)) {
              errors.add(explain(status, body));
              return;
            }
            j.remaining.delete(id);
            synced.set(id, { itemId: body.id, etag: body.eTag || body['@odata.etag'] || '', base: sent });
            noteSeen(body);
          },
        });
      }
      await batch(requests, report);
      if (j.remaining.size) throw new Error(`${j.remaining.size} of ${j.total} rows were not uploaded. ${[...errors].join(' ')}`);

      // Every row is in. Switch everyone over, CurrentRound last.
      await writeSettings([
        ['CurrentKeys', JSON.stringify(j.keys)],
        ['CurrentRound', j.round],
        [marker, JSON.stringify(earlier.filter((k) => !j.keys.includes(k)))],
      ]);
      currentRound = j.round;
      currentKeys = j.keys;
      job = null;
      store.restoreDirty({ rows: [], log: j.log, deleted: [] });
      await saveAll();
    });
  },

  unfinishedPublish: () => (job ? progress(job) : null),

  poll: () =>
    inTurn(async () => {
      if (job) return false;
      const settings = await readSettings();
      const round = settings.get('CurrentRound')?.value || '';
      const keys = round ? parseKeys(settings.get('CurrentKeys')?.value) : [];
      if (round !== currentRound || keys.join() !== currentKeys.join()) return true;
      // Look back two minutes further than the newest change seen: writes can land out of order.
      const since = lastSeen ? new Date(Date.parse(lastSeen) - 120_000).toISOString().replace(/\.\d+Z$/, 'Z') : '';
      const items = await Promise.all(currentKeys.map((k) => readRowItems(k, since)));
      if (job) return false; // a new round was loaded while we were reading the old one
      absorb(items.flat(), (id) => store.isDirty(id));
      return false;
    }),

  conflicts: () => [...held.values()].map((h) => h.view),
  onConflicts(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  resolveConflict(id, choices) {
    const settled = settle(id, choices);
    conflictsChanged();
    return settled;
  },

  clear() {
    synced.clear();
    held.clear();
    unsureRows.clear();
    unsureLogs.clear();
    currentRound = '';
    currentKeys = [];
    lastSeen = '';
    job = null;
    conflictsChanged();
  },
};
