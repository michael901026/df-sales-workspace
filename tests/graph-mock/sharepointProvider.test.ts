/** The SharePoint backend against a simulated Graph: loading, saving, conflicts, publishing. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dataset, Role, Row } from '../../src/logic/types';
import { FakeGraph, type Call } from './fakeGraph';

vi.mock('../../src/auth/msal', () => ({ getToken: async () => 'token' }));

let graph: FakeGraph;
const NOV = 10;
const DEC = 11;

function makeRow(n: number, over: Partial<Row> = {}): Row {
  return {
    id: `DF12|AMEA|2030|r${n}`, round: 'DF12', region: 'AMEA', year: 2030, sheet: 'DF12_2030', srcRow: n, nativeUom: 'tons',
    pic: 'Alice', priority: '5-Forecast', zone: 'Z', dest: '', factory: 'F1', custCode: `C${n}`, buyer: 'CUST-A', shipToCode: '', shipTo: '',
    material: `MAT${n}`, desc: 'Item', nw: 100, pack: 24, bu: 'AMBIENT', species: 'N/A', style: 'N/A', pkg: 'N/A',
    oilDigit: '', oilType: '', oilSource: '', origin: 'file', status: 'active', masterStatus: 'verified',
    pendingPic: null, verifySap: false, qty: new Array(12).fill(10), base: new Array(12).fill(10), baseNative: null, ...over,
  };
}
const dataset = (rows: Row[], over: Partial<Dataset> = {}): Dataset => ({
  region: 'AMEA', round: 'DF12', year: 2030, sheetName: 'DF12_2030', nativeUom: 'tons', fileName: 'a.xlsx', rows, ...over,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => makeRow(i + 1));

/** One person's browser: its own copy of the app, all sharing the same SharePoint. */
async function client(user: string, { load = true } = {}) {
  vi.resetModules();
  const { config } = await import('../../src/logic/config');
  Object.assign(config.sharepoint, { siteHost: 'thaiunion.sharepoint.com', sitePath: '/sites/Test' });
  const { store } = await import('../../src/data/store');
  const { sharepointProvider: provider } = await import('../../src/data/providers/sharepointProvider');
  const fetchAs = graph.fetchAs(user);
  const as = async <T>(fn: () => Promise<T>): Promise<T> => {
    vi.stubGlobal('fetch', fetchAs);
    return fn();
  };
  const init = await as(() => provider.init());
  if (init.ok) store.setUser(init.user!);
  const c = {
    store, provider, init,
    load: () => as(() => provider.load()),
    save: () => as(() => provider.save()),
    poll: () => as(() => provider.poll()),
    edit: (n: number, m: number, tons: number) => store.setQty([{ id: `DF12|AMEA|2030|r${n}`, m, tons }]),
    qty: (n: number, m: number) => store.byId(`DF12|AMEA|2030|r${n}`)!.qty[m],
    publish: async (sets: Dataset[]) => {
      await as(() => provider.checkPublish(sets));
      store.loadDatasets(sets, ['a.xlsx']);
      await as(() => provider.publishRound());
    },
    resume: () => as(() => provider.publishRound()),
  };
  if (init.ok && load) await c.load();
  return c;
}
const saved = (n: number, m: number) => graph.row(`DF12|AMEA|2030|r${n}`).fields[`Month${String(m + 1).padStart(2, '0')}`];
const logTypes = () => graph.items('DF_ChangeLog').map((i) => i.fields.ChangeType);
const isRowPost = (c: Call) => c.method === 'POST' && c.url.includes('/DF_Rows/');

function addUser(name: string, role: Role | string) {
  graph.add('DF_Users', { Title: `${name.toLowerCase()}@example.test`, PICName: name, Role: role });
}

beforeEach(() => {
  graph = new FakeGraph();
  addUser('Boss', 'admin');
  addUser('Alice', 'Sales');
  addUser('Vera', 'viewer');
});

describe('signing in', () => {
  it('takes name and role from DF_Users', async () => {
    expect((await client('Alice')).init.user).toEqual({ name: 'Alice', role: 'sales' });
  });
  it('refuses someone who is not listed', async () => {
    const r = (await client('Mallory')).init;
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('not set up in DF_Users');
  });
  it('gives an unrecognised role view-only access', async () => {
    addUser('Typo', 'admn');
    expect((await client('Typo')).init.user!.role).toBe('viewer');
  });
  it('explains missing SharePoint permission', async () => {
    graph.intercept = () => ({ status: 403, body: {} });
    expect((await client('Alice')).init.reason).toContain('No access to DF data');
  });
});

describe('publishing a round', () => {
  it('uploads every row exactly once and other users can load it, across pages', async () => {
    graph.pageSize = 7;
    const boss = await client('Boss');
    await boss.publish([dataset(many(45))]);
    expect(graph.items('DF_Rows')).toHaveLength(45);
    expect(graph.setting('CurrentRound')).toBe('DF12');
    await boss.save(); // the autosave that follows loading must not send the rows again
    expect(graph.items('DF_Rows')).toHaveLength(45);
    const alice = await client('Alice');
    expect(alice.store.state.rows).toHaveLength(45);
    expect(alice.qty(3, NOV)).toBe(10);
  });

  it('retries throttled rows', async () => {
    let n = 0;
    graph.intercept = (c) => (isRowPost(c) && n++ < 5 ? { status: 429, headers: { 'Retry-After': '0' }, body: {} } : undefined);
    await (await client('Boss')).publish([dataset(many(30))]);
    expect(graph.items('DF_Rows')).toHaveLength(30);
  });

  it('does not go live when rows fail, then resumes without duplicates', async () => {
    const boss = await client('Boss');
    graph.intercept = (c) => (isRowPost(c) && c.body.fields.SourceRow > 25 ? { status: 500, body: {} } : undefined);
    await expect(boss.publish([dataset(many(30))])).rejects.toThrow('5 of 30 rows were not uploaded');
    expect(graph.setting('CurrentRound')).toBeUndefined();
    expect(boss.provider.unfinishedPublish()).toEqual({ round: 'DF12', done: 25, total: 30 });
    graph.intercept = null;
    boss.edit(2, NOV, 99); // edited between the two attempts: one row already uploaded, one not
    boss.edit(28, NOV, 98);
    await boss.save(); // autosave stays out of it
    expect(graph.items('DF_Rows')).toHaveLength(25);
    expect(logTypes()).toEqual([]);
    await boss.resume();
    expect(graph.items('DF_Rows')).toHaveLength(30);
    expect([saved(2, NOV), saved(28, NOV)]).toEqual([99, 98]);
    expect(graph.items('DF_ChangeLog').map((i) => i.fields.Round)).toEqual(['DF12', 'DF12']);
    expect(graph.setting('CurrentRound')).toBe('DF12');
    expect(boss.store.hasDirty()).toBe(false);
  });

  it.each(['before', 'after'] as const)('carries on after the page was closed mid-upload (connection lost %s a batch)', async (when) => {
    graph.drop = (c) => (c.url === '/$batch' && c.body.requests.some((r: any) => r.body?.fields?.SourceRow === 25) ? when : undefined);
    await expect((await client('Boss')).publish([dataset(many(50))])).rejects.toThrow();
    graph.drop = null;
    const again = await client('Boss');
    await expect(again.provider.checkPublish([dataset(many(50).map((r) => ({ ...r, qty: new Array(12).fill(1) })))])).rejects.toThrow("don't match these files");
    await again.publish([dataset(many(50))]);
    expect(graph.items('DF_Rows')).toHaveLength(50);
  });

  it('refuses a round that already exists, before touching the workspace', async () => {
    const boss = await client('Boss');
    await boss.publish([dataset(many(3))]);
    await expect(boss.publish([dataset(many(3))])).rejects.toThrow('already exists');
    expect(boss.store.hasDirty()).toBe(false);
  });

  it('is for admins only', async () => {
    const alice = await client('Alice');
    await expect(alice.provider.checkPublish([dataset(many(1))])).rejects.toThrow('Only an admin');
    await expect(alice.provider.publishRound()).rejects.toThrow('Only an admin');
  });

  it('tells people working on the old round', async () => {
    const boss = await client('Boss');
    await boss.publish([dataset(many(1))]);
    const alice = await client('Alice');
    expect(await alice.poll()).toBe(false);
    await boss.publish([dataset([makeRow(1, { id: 'DF13|AMEA|2030|r1', round: 'DF13' })], { round: 'DF13' })]);
    expect(await alice.poll()).toBe(true);
  });
});

describe('with a published round', () => {
  let boss: Awaited<ReturnType<typeof client>>;
  let alice: Awaited<ReturnType<typeof client>>;
  beforeEach(async () => {
    boss = await client('Boss');
    await boss.publish([dataset(many(5))]);
    alice = await client('Alice');
    graph.calls = [];
  });

  it('saves an edit and its log entry, and the other user sees it', async () => {
    alice.edit(1, NOV, 12.5);
    await alice.save();
    expect(saved(1, NOV)).toBe(12.5);
    expect(logTypes()).toEqual(['QTY']);
    await boss.poll();
    expect(boss.qty(1, NOV)).toBe(12.5);
    expect(boss.store.hasDirty()).toBe(false);
  });

  it('keeps saving the same row when SharePoint leaves out the version tag', async () => {
    graph.hideEtag = true;
    for (const v of [1, 2, 3]) {
      alice.edit(1, NOV, v);
      await alice.save();
      expect(saved(1, NOV)).toBe(v);
    }
    expect(alice.provider.conflicts()).toEqual([]);
  });

  it('merges edits to different months without asking', async () => {
    boss.edit(1, NOV, 20);
    alice.edit(1, DEC, 30);
    await boss.save();
    await alice.save();
    expect([saved(1, NOV), saved(1, DEC)]).toEqual([20, 30]);
    expect(alice.qty(1, NOV)).toBe(20);
    expect(alice.provider.conflicts()).toEqual([]);
    expect(alice.store.hasDirty()).toBe(false);
    expect(logTypes()).toEqual(['QTY', 'QTY']);
  });

  describe.each(['save', 'poll'] as const)('when both edited the same month (noticed on %s)', (how) => {
    beforeEach(async () => {
      boss.edit(1, NOV, 20);
      alice.edit(1, NOV, 30);
      alice.edit(1, DEC, 31);
      alice.edit(2, NOV, 7);
      await boss.save();
      await alice[how]();
      await alice.save();
    });

    it('overwrites nothing, loses nothing, and still saves other rows', async () => {
      expect(saved(1, NOV)).toBe(20);
      expect(alice.qty(1, NOV)).toBe(30);
      expect(saved(2, NOV)).toBe(7);
      expect(alice.store.hasDirty()).toBe(true);
      expect(alice.provider.conflicts()).toEqual([
        { id: 'DF12|AMEA|2030|r1', by: 'Boss', items: [{ key: `m${NOV}`, label: 'Nov-2030 (tons)', mine: 30, theirs: 20 }] },
      ]);
    });

    it('Mine: replaces their value', async () => {
      expect(alice.provider.resolveConflict('DF12|AMEA|2030|r1', { [`m${NOV}`]: 'mine' })).toBe(true);
      await alice.save();
      expect([saved(1, NOV), saved(1, DEC)]).toEqual([30, 31]);
      expect(alice.store.hasDirty()).toBe(false);
      expect(logTypes()).toContain('CONFLICT');
    });

    it('Theirs: keeps their value but still saves my other month', async () => {
      alice.provider.resolveConflict('DF12|AMEA|2030|r1', { [`m${NOV}`]: 'theirs' });
      await alice.save();
      expect([saved(1, NOV), saved(1, DEC)]).toEqual([20, 31]);
      expect(alice.qty(1, NOV)).toBe(20);
      expect(alice.store.hasDirty()).toBe(false);
    });

    it('asks again if they change it once more before the choice is saved', async () => {
      boss.edit(1, NOV, 21);
      await boss.save();
      alice.provider.resolveConflict('DF12|AMEA|2030|r1', { [`m${NOV}`]: 'mine' });
      await alice.save();
      expect(saved(1, NOV)).toBe(21);
      expect(alice.provider.conflicts()[0].items[0]).toMatchObject({ mine: 30, theirs: 21 });
    });
  });

  it("undo cannot bring back a version from before someone else's change", async () => {
    alice.edit(1, NOV, 30);
    await alice.save();
    boss.edit(1, DEC, 40);
    await boss.save(); // merges with Alice's
    await alice.poll();
    expect(alice.store.undo()).toBeNull();
    expect(saved(1, DEC)).toBe(40);
  });

  it('keeps an edit through a lost connection, whether or not it had arrived', async () => {
    for (const [when, v] of [['before', 41], ['after', 42]] as const) {
      graph.drop = (c) => (c.url === '/$batch' ? when : undefined);
      alice.edit(1, NOV, v);
      await expect(alice.save()).rejects.toThrow();
      expect(alice.store.hasDirty()).toBe(true);
      graph.drop = null;
      await alice.save();
      expect(saved(1, NOV)).toBe(v);
      expect(alice.store.hasDirty()).toBe(false);
      expect(alice.provider.conflicts()).toEqual([]);
    }
    expect(logTypes()).toEqual(['QTY', 'QTY']);
  });

  it('keeps an edit SharePoint refuses, and says why', async () => {
    graph.intercept = (c) => (c.method === 'PATCH' ? { status: 403, body: {} } : undefined);
    alice.edit(1, NOV, 5);
    await expect(alice.save()).rejects.toThrow('permission');
    expect(alice.store.hasDirty()).toBe(true);
    expect(logTypes()).toEqual([]); // no log entry for a change that did not happen
  });

  it('does not create an added row or a log entry twice when the answer was lost', async () => {
    graph.drop = (c) => (c.url === '/$batch' ? 'after' : undefined);
    alice.store.addRows([{ region: 'AMEA', year: 2030, pic: 'Alice', priority: '5-Forecast', custCode: 'C9', material: 'X', qty: new Array(12).fill(1) }]);
    await expect(alice.save()).rejects.toThrow();
    graph.drop = (c) => (c.url === '/$batch' && c.body.requests[0].url.includes('ChangeLog') && c.body.requests[0].method === 'POST' ? 'after' : undefined);
    await expect(alice.save()).rejects.toThrow();
    graph.drop = null;
    await alice.save();
    expect(graph.items('DF_Rows')).toHaveLength(6);
    expect(logTypes()).toEqual(['ROW_ADD']);
    expect(alice.store.hasDirty()).toBe(false);
  });

  it('removes a row that was added, lost contact over, and undone', async () => {
    graph.drop = (c) => (c.url === '/$batch' ? 'after' : undefined);
    alice.store.addRows([{ region: 'AMEA', year: 2030, pic: 'Alice', priority: '5-Forecast', custCode: 'C9', material: 'X', qty: new Array(12).fill(1) }]);
    await expect(alice.save()).rejects.toThrow();
    alice.store.undo();
    graph.drop = null;
    await alice.save();
    expect(graph.items('DF_Rows')).toHaveLength(5);
    expect(alice.store.state.rows).toHaveLength(5);
  });

  it('keeps typing that happens while a save is on its way', async () => {
    alice.edit(1, NOV, 1);
    const saving = alice.save();
    await new Promise((r) => setTimeout(r, 0));
    alice.edit(1, NOV, 2);
    await saving;
    await alice.save();
    expect(saved(1, NOV)).toBe(2);
    expect(alice.provider.conflicts()).toEqual([]);
  });

  it('saves masters once, for admins, and shares them', async () => {
    boss.store.importMasterFile({ picOverrides: { C1: 'Alice' }, materials: [{ code: 'M9', desc: 'New' } as any] });
    boss.store.importOfficialOil(new Map([['AB:9AA', 'Brine']]));
    await boss.save();
    graph.calls = [];
    await boss.save();
    expect(graph.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    const other = await client('Alice');
    expect(other.store.state.masterAdds.picOverrides).toEqual({ C1: 'Alice' });
    expect(other.store.state.masterAdds.materials.map((m) => m.code)).toEqual(['M9']);
    expect(other.store.state.officialOil.get('AB:9AA')).toBe('Brine');
  });

  it('lets a viewer look but not change anything', async () => {
    const vera = await client('Vera');
    expect(vera.store.state.rows).toHaveLength(5);
    expect(vera.edit(1, NOV, 1).applied).toBe(0);
    expect(() => vera.store.addRows([{ region: 'AMEA', year: 2030, pic: 'Vera', priority: '5-Forecast', custCode: 'C9', material: 'X', qty: [] }])).toThrow();
  });
});
