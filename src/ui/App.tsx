/** Application shell: header, tabs, filters, upload, exports, persistence. Ported from ui__app.js. */
import { useEffect, useMemo, useState } from 'react';
import { config, loadRuntimeConfig, hasSharePointConfig } from '../logic/config';
import { fmt, uniqSorted, stamp } from '../logic/util';
import * as U from '../logic/units';
import * as rules from '../logic/rules';
import { exportDf, exportPowerBi, exportLog, exportMasters } from '../logic/exporter';
import { store } from '../data/store';
import { useStoreState, getStoreVersion } from '../data/useStore';
import { loadLocal, scheduleSave, setSyncListener, type SyncState } from '../data/persistence';
import { sharepointProvider } from '../data/providers/sharepointProvider';
import { handleRedirect, signIn, signOut } from '../auth/msal';
import * as V from './viewState';
import { ToastHost, toast } from './common';
import { ModalHost, DrawerHost, isModalOpen, onNavigate } from './dialogHost';
import { Dropzone } from './Dropzone';
import { Dashboard } from './Dashboard';
import { Grid } from './Grid';
import { Review, Health, ChangeLog, reviewCount } from './Review';
import { Admin } from './Admin';
import { downloadWorkbook } from './download';
import { setPublisher } from './upload';
import { openConflictDialog } from './ConflictDialog';

function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | null = null;
  return (...args: A) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

const TABS: Array<[string, string]> = [
  ['dashboard', 'Dashboard'],
  ['grid', 'Data entry'],
  ['review', 'Review'],
  ['health', 'Data health'],
  ['log', 'Change log'],
  ['admin', 'Admin'],
];

type BootState = 'checking' | 'local' | 'signedOut' | 'ready' | 'error';

export function App() {
  const [boot, setBoot] = useState<BootState>('checking');
  const [bootError, setBootError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadRuntimeConfig();
      if (cancelled) return;
      if (!hasSharePointConfig()) {
        setBoot('local');
        return;
      }
      const account = await handleRedirect();
      if (cancelled) return;
      if (!account) {
        setBoot('signedOut');
        return;
      }
      const res = await sharepointProvider.init();
      if (cancelled) return;
      if (!res.ok) {
        setBootError(res.reason || 'Sign-in failed.');
        setBoot('error');
        return;
      }
      store.setUser(res.user!);
      setBoot('ready');
    })().catch((e) => {
      if (cancelled) return;
      setBootError((e as Error).message || 'Sign-in failed.');
      setBoot('error');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (boot === 'checking') return <div className="hero"><p className="muted">Starting…</p></div>;
  if (boot === 'signedOut') {
    return (
      <div className="hero">
        <h2>{config.appName}</h2>
        <p className="muted">Sign in with your Thai Union Microsoft account to continue.</p>
        <button type="button" className="btn primary" onClick={() => signIn()}>Sign in with Microsoft</button>
      </div>
    );
  }
  if (boot === 'error') {
    return (
      <div className="hero">
        <h2>Couldn't sign you in</h2>
        <div className="notice bad">{bootError}</div>
        <button type="button" className="btn" onClick={() => signOut()}>Sign out and try again</button>
      </div>
    );
  }
  return <Shell dataMode={boot === 'ready' ? 'sharepoint' : 'local'} />;
}

/** Wire the store to SharePoint: load, autosave with retry, polling, publishing. Returns the clean-up. */
function connectSharePoint(
  setSync: (s: { state: SyncState; text: string }) => void,
  setConflicts: (n: number) => void,
  setUnfinished: (resume: (() => void) | null) => void,
  setTab: (tab: string) => void
) {
  const provider = sharepointProvider;
  let stopped = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let newRound = false;

  const ready = () => {
    if (newRound) setSync({ state: 'error', text: 'A new round was published. Reload the page.' });
    else setSync({ state: 'ok', text: `SharePoint · signed in as ${store.state.user.name}` });
  };
  const scheduleSave = (ms = 700) => {
    clearTimeout(saveTimer);
    if (!stopped) saveTimer = setTimeout(save, ms);
  };
  async function save() {
    if (provider.unfinishedPublish()) return; // publishing saves everything when it completes
    if (store.hasDirty()) setSync({ state: 'saving', text: 'Saving to SharePoint…' });
    try {
      await provider.save();
      failures = 0;
      if (!stopped) ready();
    } catch (e) {
      console.error('[DFW] save failed', e);
      failures++;
      if (stopped) return;
      setSync({ state: 'error', text: `Not saved, will try again. ${(e as Error).message}` });
      scheduleSave(Math.min(60_000, 2500 * 2 ** failures));
    }
  }
  function schedulePoll() {
    if (!stopped) pollTimer = setTimeout(poll, config.sharepoint.pollSeconds * 1000);
  }
  async function poll() {
    try {
      if ((await provider.poll()) && !newRound && !stopped) {
        newRound = true;
        ready();
        toast('An admin published a new round. Reload the page to work on it.', 'warn', 15000);
      }
    } catch (e) {
      console.error('[DFW] poll failed', e); // tried again next time
    }
    schedulePoll();
  }
  async function publish() {
    setUnfinished(null);
    try {
      await provider.publishRound((p) => {
        if (!stopped) setSync({ state: 'saving', text: `Uploading ${p.round}: ${fmt(p.done)} of ${fmt(p.total)} rows. Keep this page open.` });
      });
      if (stopped) return;
      ready();
      toast(`${store.state.meta.round} is published. Everyone can work on it now.`, 'ok', 8000);
    } catch (e) {
      console.error('[DFW] publish failed', e);
      if (stopped) return;
      const left = provider.unfinishedPublish();
      setSync({ state: 'error', text: left ? `Upload stopped at ${fmt(left.done)} of ${fmt(left.total)} rows` : 'Published, but some changes are not saved yet' });
      toast((e as Error).message, 'bad', 10000);
      if (left) setUnfinished(() => void publish());
      else scheduleSave(5000);
    }
  }

  let known = 0;
  const offConflicts = provider.onConflicts(() => {
    const n = provider.conflicts().length;
    if (stopped) return;
    setConflicts(n);
    // Don't close a form the user is filling in; the header button stays until it's settled.
    if (n > known && !isModalOpen()) openConflictDialog(provider);
    known = n;
  });
  setPublisher({ check: (datasets) => provider.checkPublish(datasets), publish: () => void publish() });
  setSync({ state: 'saving', text: 'Loading from SharePoint…' });
  provider
    .load()
    .then(() => {
      if (stopped) return;
      const years = uniqSorted(store.state.rows.map((r) => String(r.year)));
      V.set({ year: years[years.length - 1] || '' });
      if (store.state.user.role === 'sales') V.set({ pic: store.state.user.name });
      ready();
      schedulePoll();
    })
    .catch((e) => {
      if (stopped) return;
      console.error('[DFW] load failed', e);
      setSync({ state: 'error', text: 'Could not load from SharePoint. Reload the page to try again.' });
      toast((e as Error).message, 'bad', 8000);
    });

  const offChange = store.on('change', () => scheduleSave());
  const offNav = onNavigate((t) => setTab(t));
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (store.hasDirty() || provider.unfinishedPublish()) {
      e.preventDefault();
      e.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  return () => {
    stopped = true;
    clearTimeout(saveTimer);
    clearTimeout(pollTimer);
    offConflicts();
    offChange();
    offNav();
    setPublisher(null);
    provider.clear();
    window.removeEventListener('beforeunload', onBeforeUnload);
  };
}

function Shell({ dataMode }: { dataMode: 'local' | 'sharepoint' }) {
  const S = useStoreState();
  const f = V.useViewState();
  const [tab, setTab] = useState('dashboard');
  const [sync, setSync] = useState<{ state: SyncState; text: string }>({ state: 'ok', text: 'Starting…' });
  const [exportOpen, setExportOpen] = useState(false);
  const [conflicts, setConflicts] = useState(0);
  const [unfinished, setUnfinishedState] = useState<{ resume: () => void } | null>(null);

  useEffect(() => {
    if (dataMode === 'sharepoint') return connectSharePoint(setSync, setConflicts, (resume) => setUnfinishedState(resume && { resume }), setTab);

    setSyncListener((state, text) => setSync({ state, text }));
    const restored = loadLocal();
    if (restored) {
      const years = uniqSorted(store.state.rows.map((r) => String(r.year)));
      V.set({ year: years[years.length - 1] || '' });
      if (store.state.user.role === 'sales') V.set({ pic: store.state.user.name });
      toast(`Restored your workspace from ${store.state.meta.loadedAt ? new Date(store.state.meta.loadedAt).toLocaleString() : 'earlier'}.`);
    }
    setSync({ state: 'ok', text: 'Local mode · this browser' });

    const offLoaded = store.on('loaded', () => scheduleSave());
    const offChange = store.on('change', () => scheduleSave());
    const offNav = onNavigate((t) => setTab(t));
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement)?.tagName)) {
        const l = store.undo();
        if (l) toast(`Undone: ${l}`);
      }
    };
    document.addEventListener('keydown', onKey);
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (store.hasDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      offLoaded();
      offChange();
      offNav();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dataMode]);

  const hasRows = S.rows.length > 0;
  const isAdmin = rules.isAdmin(S.user);
  const activeTab = hasRows ? tab : tab === 'admin' ? 'admin' : 'empty';

  function doExport(kind: string) {
    setExportOpen(false);
    if (!S.rows.length) {
      toast('Nothing to export yet.', 'bad');
      return;
    }
    if (kind === 'df') {
      const rows = S.rows.filter((r) => (!f.region || r.region === f.region) && (!f.year || String(r.year) === String(f.year)));
      downloadWorkbook(exportDf(store, rows), `DF_Workspace_${f.region || 'AllRegions'}_${f.year || 'AllYears'}_${stamp()}.xlsx`);
    } else if (kind === 'dfall') downloadWorkbook(exportDf(store, S.rows), `DF_Workspace_All_${stamp()}.xlsx`);
    else if (kind === 'pbi') downloadWorkbook(exportPowerBi(store, S.rows), `DF_PowerBI_${stamp()}.xlsx`);
    else if (kind === 'log') downloadWorkbook(exportLog(store), `DF_ChangeLog_${stamp()}.xlsx`);
    else if (kind === 'masters') downloadWorkbook(exportMasters(store), `DF_Masters_${stamp()}.xlsx`);
    toast('Export created — check your downloads.', 'ok');
  }

  const n = reviewCount();

  return (
    <>
      <header className="app-header">
        <div className="brand">
          {config.appName}
          <small>v{config.version}</small>
        </div>
        <span className="pill">{S.rows.length ? `${S.meta.round} · ${fmt(S.rows.length)} rows` : 'No data'}</span>
        <span className={`pill ${sync.state === 'saving' ? 'saving' : sync.state === 'error' ? 'error' : ''}`}>
          <span className="dot" />
          <span>{sync.text}</span>
        </span>
        {unfinished ? (
          <button type="button" className="btn sm" onClick={unfinished.resume}>Resume upload</button>
        ) : null}
        {conflicts ? (
          <button type="button" className="btn sm bad" onClick={() => openConflictDialog(sharepointProvider)}>
            {conflicts} edit{conflicts > 1 ? 's' : ''} to settle
          </button>
        ) : null}
        <span className="header-spacer" />
        <label className="small" style={{ opacity: 0.85 }}>Signed in as</label>
        {dataMode === 'sharepoint' ? (
          <>
            <span className="pill">{S.user.name} · {S.user.role}</span>
            <button type="button" className="btn ghost sm" onClick={() => signOut()}>Sign out</button>
          </>
        ) : (
          <UserSelect />
        )}
        <div className="menu">
          <button type="button" className="btn" aria-haspopup="true" onClick={() => setExportOpen((v) => !v)}>
            Export ▾
          </button>
          {exportOpen ? (
            <div className="menu-list" role="menu" onMouseLeave={() => setExportOpen(false)}>
              <button type="button" onClick={() => doExport('df')}>Edited DF workbook (region/year in filter)</button>
              <button type="button" onClick={() => doExport('dfall')}>Edited DF workbook (all regions)</button>
              <button type="button" onClick={() => doExport('pbi')}>Power BI long table (tons, cartons, cans)</button>
              <button type="button" onClick={() => doExport('log')}>Change log</button>
              <button type="button" onClick={() => doExport('masters')}>Master data (also import template)</button>
            </div>
          ) : null}
        </div>
      </header>
      <nav className="tabs" role="tablist">
        {TABS.map(([k, l]) => {
          if (k === 'admin' && !isAdmin) return null;
          return (
            <button key={k} type="button" className={`tab ${tab === k ? 'active' : ''}`} role="tab" onClick={() => setTab(k)}>
              {l}
              {k === 'review' && n ? <span className="badge">{n}</span> : null}
            </button>
          );
        })}
      </nav>
      {hasRows && ['dashboard', 'grid'].includes(tab) ? <Filters /> : null}
      <main>
        {activeTab === 'empty' ? <EmptyState /> : null}
        {activeTab === 'dashboard' ? <Dashboard /> : null}
        {activeTab === 'grid' ? <Grid /> : null}
        {activeTab === 'review' ? <Review /> : null}
        {activeTab === 'health' ? <Health /> : null}
        {activeTab === 'log' ? <ChangeLog /> : null}
        {activeTab === 'admin' ? <Admin shared={dataMode === 'sharepoint'} /> : null}
      </main>
      <ToastHost />
      <ModalHost />
      <DrawerHost />
    </>
  );
}

function UserSelect() {
  const S = useStoreState();
  const pics = S.masters ? S.masters.pics : [];
  const value = `${S.user.role}|${S.user.name}`;
  return (
    <select
      aria-label="User"
      value={value}
      onChange={(e) => {
        const [role, ...name] = e.target.value.split('|');
        store.setUser({ role: role as 'admin' | 'sales', name: name.join('|') });
        V.set({ pic: role === 'sales' ? name.join('|') : '' });
      }}
    >
      <option value="admin|Michael (Admin)">Michael (Admin)</option>
      {pics.map((p) => (
        <option key={p} value={`sales|${p}`}>
          Sales · {p}
        </option>
      ))}
    </select>
  );
}

function EmptyState() {
  const S = useStoreState();
  const admin = rules.isAdmin(S.user);
  return (
    <div className="hero">
      <h2>Start a DF round</h2>
      <p className="muted">
        {admin
          ? 'Upload the consolidated DF files from the DF HTML tool (AMEA, AMER, EUROPE, Loins). Sheets named like DF12_2027 or Loins_2027 are read.'
          : 'No DF round is loaded yet. Ask the admin to upload the files.'}
      </p>
      {admin ? <Dropzone /> : null}
    </div>
  );
}

function Filters() {
  const S = useStoreState();
  const f = V.useViewState();
  const regions = useMemo(() => uniqSorted(S.rows.map((r) => r.region)), [getStoreVersion()]);
  const years = useMemo(() => uniqSorted(S.rows.map((r) => String(r.year))), [getStoreVersion()]);
  const prios = [
    { value: 'current', label: 'Current round (excl. Last Round)' },
    ...config.priorities.map((p) => ({ value: p.key, label: p.key })),
    { value: config.rules.lastRoundLabel, label: 'Last Round only' },
    { value: 'all', label: 'All incl. Last Round' },
  ];
  const chips = Object.entries(f.cross).map(([k, v]) => (
    <span className="chip" key={k}>
      {V.CROSS_LABEL[k] || k}: {v}{' '}
      <button type="button" aria-label="Remove filter" onClick={() => V.clearCross(k)}>✕</button>
    </span>
  ));
  if (f.health) chips.push(
    <span className="chip" key="__health">
      Check: {f.health.label}{' '}
      <button type="button" aria-label="Remove filter" onClick={() => V.set({ health: null })}>✕</button>
    </span>
  );
  const onSearch = useMemo(() => debounce((v: string) => V.set({ search: v }), 250), []);

  return (
    <div className="filters">
      <div className="field">
        <label>Region</label>
        <select value={f.region} onChange={(e) => V.set({ region: e.target.value })}>
          <option value="">All regions</option>
          {regions.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label>Year</label>
        <select value={f.year} onChange={(e) => V.set({ year: e.target.value })}>
          <option value="">All years</option>
          {years.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label>Sales PIC</label>
        <select value={f.pic} onChange={(e) => V.set({ pic: e.target.value })}>
          <option value="">All PICs</option>
          {(S.masters?.pics || []).map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label>Priority</label>
        <select value={f.priority} onChange={(e) => V.set({ priority: e.target.value })}>
          {prios.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label>Approval</label>
        <select value={f.approval} onChange={(e) => V.set({ approval: e.target.value })}>
          <option value="">All</option>
          <option value="approved">Approved only</option>
          <option value="pending">Pending only</option>
          <option value="attention">Needs attention</option>
        </select>
      </div>
      <div className="field" style={{ flex: 1, minWidth: 180 }}>
        <label>Search</label>
        <input type="search" placeholder="Customer, material, description…" defaultValue={f.search} onChange={(e) => onSearch(e.target.value)} />
      </div>
      <div className="field">
        <span className="label">Unit</span>
        <div className="seg" role="group" aria-label="Unit of measure">
          {U.UOMS.map((u) => (
            <button key={u} type="button" className={f.uom === u ? 'on' : ''} aria-pressed={f.uom === u} onClick={() => V.set({ uom: u })}>
              {u === 'tons' ? 'Tons' : u === 'cartons' ? 'Cartons' : 'Cans'}
            </button>
          ))}
        </div>
      </div>
      {chips.length ? (
        <div className="chips" style={{ flexBasis: '100%' }}>
          {chips}
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => {
              V.set({ health: null });
              V.clearCross();
            }}
          >
            Clear chart filters
          </button>
        </div>
      ) : null}
    </div>
  );
}
