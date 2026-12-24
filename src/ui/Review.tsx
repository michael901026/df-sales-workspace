/** Review queue (approvals), Data health checks, and Change log views. Ported from ui__review.js. */
import { useMemo, type ReactNode } from 'react';
import { fmt, MONTHS, uniqSorted } from '../logic/util';
import * as U from '../logic/units';
import { config } from '../logic/config';
import * as rules from '../logic/rules';
import { store } from '../data/store';
import { useStoreState, getStoreVersion } from '../data/useStore';
import * as V from './viewState';
import { toast } from './common';
import { goToTab } from './dialogHost';
import { openMapTempDialog } from './Dialogs';
import { openRowDetails } from './Grid';
import { downloadWorkbook } from './download';
import { exportLog } from '../logic/exporter';
import { stamp } from '../logic/util';
import type { Row } from '../logic/types';

const LR = config.rules.lastRoundLabel;
const tons = (r: Row) => r.qty.reduce((a, b) => a + b, 0);

function groupBy(rows: Row[], k: 'material') {
  const m = new Map<string, Row[]>();
  rows.forEach((r) => {
    if (!m.has(r[k])) m.set(r[k], []);
    m.get(r[k])!.push(r);
  });
  return m;
}
function queues(allRows: Row[]) {
  const rows = allRows.filter((r) => r.status !== 'rejected');
  return {
    pic: rows.filter((r) => r.pendingPic),
    added: rows.filter((r) => r.status === 'pending'),
    newItems: groupBy(rows.filter((r) => r.masterStatus === 'unverified'), 'material'),
    temp: groupBy(rows.filter((r) => r.masterStatus === 'temp'), 'material'),
    sap: rows.filter((r) => r.verifySap && r.status !== 'pending'),
  };
}
export function reviewCount(): number {
  const q = queues(store.state.rows);
  return q.pic.length + q.added.length + q.newItems.size + q.temp.size + q.sap.length;
}

function act(kind: string, key: string, admin: boolean) {
  if (!admin) return <span className="muted small">waiting for admin</span>;
  return (
    <>
      <button
        type="button"
        className="btn sm ok"
        onClick={() => {
          try {
            const r = store.review(kind as 'pic' | 'row' | 'sap' | 'material', [key], 'approve');
            toast(`Approved (${r.count}).`, 'ok');
          } catch (e) {
            toast((e as Error).message, 'bad');
          }
        }}
      >
        Approve
      </button>{' '}
      <button
        type="button"
        className="btn sm bad"
        onClick={() => {
          try {
            const r = store.review(kind as 'pic' | 'row' | 'sap' | 'material', [key], 'reject');
            toast(`Rejected (${r.count}).`, 'ok');
          } catch (e) {
            toast((e as Error).message, 'bad');
          }
        }}
      >
        Reject
      </button>
    </>
  );
}

function Section({ title, n, extra, children }: { title: string; n: number; extra?: ReactNode; children: ReactNode }) {
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h3>
        {title} <span className={`badge ${n ? '' : 'neutral'}`}>{n}</span>
        <span style={{ flex: 1 }} />
        {extra}
      </h3>
      {n ? <div className="scroll">{children}</div> : <p className="muted small">Nothing waiting.</p>}
    </div>
  );
}

export function Review() {
  const S = useStoreState();
  if (!S.rows.length) return null;
  const q = queues(S.rows);
  const admin = rules.isAdmin(S.user);

  function approveAll(kind: 'pic' | 'row', ids: string[]) {
    try {
      const r = store.review(kind, ids, 'approve');
      toast(`Approved ${r.count}.`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  return (
    <div>
      {admin ? null : <div className="notice info">ℹ You are viewing as Sales. Only an admin can approve; you can see the status of requests here.</div>}
      <Section
        title="PIC change requests"
        n={q.pic.length}
        extra={admin && q.pic.length > 1 ? <button type="button" className="btn sm" onClick={() => approveAll('pic', q.pic.map((r) => r.id))}>Approve all ({q.pic.length})</button> : null}
      >
        <table className="t">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Material</th>
              <th>Priority</th>
              <th>From → To</th>
              <th>Requested by</th>
              <th>Reason</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {q.pic.map((r) => (
              <tr key={r.id}>
                <td>{r.buyer}</td>
                <td>
                  <span className="link" onClick={() => openRowDetails(r.id)}>
                    {r.material}
                  </span>
                </td>
                <td>{r.priority}</td>
                <td>
                  {r.pic} → <b>{r.pendingPic!.to}</b>
                  {r.pendingPic!.remember ? <span className="tag t-pic"> remember</span> : null}
                </td>
                <td>{r.pendingPic!.by}</td>
                <td>{r.pendingPic!.reason}</td>
                <td className="nowrap">{act('pic', r.id, admin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section
        title="Added rows waiting for approval"
        n={q.added.length}
        extra={admin && q.added.length > 1 ? <button type="button" className="btn sm" onClick={() => approveAll('row', q.added.map((r) => r.id))}>Approve all ({q.added.length})</button> : null}
      >
        <table className="t">
          <thead>
            <tr>
              <th>Region</th>
              <th>Customer</th>
              <th>Material</th>
              <th>Priority</th>
              <th>PIC</th>
              <th className="right">Tons</th>
              <th>By</th>
              <th>Note</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {q.added.map((r) => (
              <tr key={r.id}>
                <td>{r.region} {r.year}</td>
                <td>{r.buyer}</td>
                <td>
                  <span className="link" onClick={() => openRowDetails(r.id)}>
                    {r.material}
                  </span>{' '}
                  {r.masterStatus !== 'verified' ? <span className={`tag ${r.masterStatus === 'temp' ? 't-temp' : 't-new'}`}>{r.masterStatus === 'temp' ? 'TEMP' : 'NEW'}</span> : null}
                </td>
                <td>{r.priority}</td>
                <td>{r.pic}</td>
                <td className="num">{fmt(tons(r), 2)}</td>
                <td>{r.createdBy}</td>
                <td>{r.note}</td>
                <td className="nowrap">{act('row', r.id, admin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="New items (code not in master)" n={q.newItems.size}>
        <table className="t">
          <thead>
            <tr>
              <th>Code</th>
              <th>Description</th>
              <th>BU</th>
              <th>NW / Pack</th>
              <th>Species</th>
              <th>Packaging</th>
              <th>Oil</th>
              <th>Rows</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {[...q.newItems.entries()].map(([code, rs]) => {
              const r = rs[0];
              return (
                <tr key={code}>
                  <td><b>{code}</b></td>
                  <td>{r.desc}</td>
                  <td>{r.bu}</td>
                  <td>{r.nw ?? '—'} / {r.pack ?? '—'}</td>
                  <td>{r.species}</td>
                  <td>{r.pkg}</td>
                  <td>{r.oilType}</td>
                  <td>{rs.length}</td>
                  <td className="nowrap">
                    {admin ? (
                      <button
                        type="button"
                        className="btn sm ok"
                        title="Add to master"
                        onClick={() => {
                          try {
                            const res = store.review('material', [code], 'approve');
                            toast(`Approved (${res.count}).`, 'ok');
                          } catch (e) {
                            toast((e as Error).message, 'bad');
                          }
                        }}
                      >
                        Approve to master
                      </button>
                    ) : (
                      <span className="muted small">waiting for admin</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>
      <Section title="Temporary codes (waiting for SAP code)" n={q.temp.size}>
        <table className="t">
          <thead>
            <tr>
              <th>Temp code</th>
              <th>Description</th>
              <th>Customer(s)</th>
              <th>Rows</th>
              <th className="right">Tons</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {[...q.temp.entries()].map(([code, rs]) => (
              <tr key={code}>
                <td><b>{code}</b></td>
                <td>{rs[0].desc}</td>
                <td>{[...new Set(rs.map((r) => r.buyer))].join(', ')}</td>
                <td>{rs.length}</td>
                <td className="num">{fmt(rs.reduce((a, r) => a + tons(r), 0), 2)}</td>
                <td>
                  {admin ? (
                    <button type="button" className="btn sm primary" onClick={() => openMapTempDialog(code)}>
                      Map to real code
                    </button>
                  ) : (
                    <span className="muted small">waiting for admin</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="Check against SAP (SO / Pipeline rows added manually)" n={q.sap.length}>
        <table className="t">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Material</th>
              <th>Priority</th>
              <th className="right">Tons</th>
              <th>Added by</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {q.sap.map((r) => (
              <tr key={r.id}>
                <td>{r.buyer}</td>
                <td>
                  <span className="link" onClick={() => openRowDetails(r.id)}>
                    {r.material}
                  </span>
                </td>
                <td>{r.priority}</td>
                <td className="num">{fmt(tons(r), 2)}</td>
                <td>{r.createdBy}</td>
                <td>
                  {admin ? (
                    <button
                      type="button"
                      className="btn sm ok"
                      onClick={() => {
                        try {
                          const res = store.review('sap', [r.id], 'approve');
                          toast(`Approved (${res.count}).`, 'ok');
                        } catch (e) {
                          toast((e as Error).message, 'bad');
                        }
                      }}
                    >
                      Confirmed in SAP
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  );
}

const CHECKS: Array<{ key: string; label: string; test: (r: Row) => boolean }> = [
  { key: 'noconv', label: 'No NW / pack size (tons only)', test: (r) => r.priority !== LR && !U.canConvert(r) && r.region !== 'LOINS' },
  { key: 'oilna', label: 'Oil type N/A', test: (r) => r.priority !== LR && r.oilType === 'N/A' },
  { key: 'oilguess', label: 'Oil type from description keyword (please confirm)', test: (r) => r.priority !== LR && r.oilSource === 'description' },
  { key: 'partial', label: 'Part cartons in carton-based files (AMEA/AMER)', test: (r) => r.priority !== LR && r.nativeUom === 'cartons' && U.canConvert(r) && r.qty.some((t) => !!t && U.isPartialCarton(t, r)) },
  { key: 'negative', label: 'Negative quantities', test: (r) => r.priority !== LR && r.qty.some((t) => t < 0) },
  { key: 'nopic', label: 'Sales PIC blank', test: (r) => !r.pic },
  { key: 'unverified', label: 'New / temp items', test: (r) => r.masterStatus !== 'verified' },
  { key: 'dupsrc', label: 'Duplicate forecast lines (same customer, ship-to, factory, material, priority 4/5)', test: () => false },
];

export function Health() {
  const S = useStoreState();
  const isFc = (r: Row) => (config.rules.editablePriorities as string[]).includes(r.priority);
  const keyOf = (r: Row) => [r.region, r.year, r.custCode, r.shipToCode, r.factory, r.material, r.priority].join('|');
  const seen = useMemo(() => {
    const m = new Map<string, number>();
    store.state.rows.filter((r) => r.status !== 'rejected').filter(isFc).forEach((r) => m.set(keyOf(r), (m.get(keyOf(r)) || 0) + 1));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getStoreVersion()]);
  if (!S.rows.length) return null;
  const rows = S.rows.filter((r) => r.status !== 'rejected');
  const checks = CHECKS.map((c) => (c.key === 'dupsrc' ? { ...c, test: (r: Row) => isFc(r) && (seen.get(keyOf(r)) || 0) > 1 } : c));
  const regions = uniqSorted(rows.map((r) => r.region));
  const oilSrc = new Map<string, number>();
  rows.filter((r) => r.priority !== LR && r.region !== 'LOINS').forEach((r) => oilSrc.set(r.oilSource, (oilSrc.get(r.oilSource) || 0) + 1));
  const lp = rules.lockPoint();

  function showCheck(c: (typeof checks)[number], region?: string) {
    V.set({ health: { label: c.label, test: c.test }, region: region || V.f.region, priority: 'all' });
    goToTab('grid');
  }

  return (
    <div>
      <div className="card" style={{ marginBottom: 12 }}>
        <h3>
          Data checks <span className="muted">current-round rows · click a number to see the rows in Data entry</span>
        </h3>
        <table className="t">
          <thead>
            <tr>
              <th>Check</th>
              {regions.map((g) => (
                <th className="right" key={g}>{g}</th>
              ))}
              <th className="right">Total</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((c) => {
              const per = regions.map((g) => rows.filter((r) => r.region === g && c.test(r)).length);
              const tot = per.reduce((a, b) => a + b, 0);
              return (
                <tr key={c.key}>
                  <td>{c.label}</td>
                  {per.map((n, i) => (
                    <td className="num" key={regions[i]}>
                      {n ? <span className="link" onClick={() => showCheck(c, regions[i])}>{fmt(n)}</span> : 0}
                    </td>
                  ))}
                  <td className="num">
                    <b>{tot ? <span className="link" onClick={() => showCheck(c)}>{fmt(tot)}</span> : 0}</b>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid2">
        <div className="card">
          <h3>Where oil type comes from <span className="muted">non-Loins rows</span></h3>
          <table className="t">
            <tbody>
              {([
                ['file', 'In the DF file'],
                ['official map', 'Official oil-code map'],
                ['code map', 'Learned from AMEA oil digits'],
                ['description', 'Description keyword'],
                ['manual', 'Entered by user'],
                ['none', 'Not found (N/A)'],
              ] as const).map(([k, l]) => (
                <tr key={k}>
                  <td>{l}</td>
                  <td className="num">{fmt(oilSrc.get(k) || 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Import an official oil-code list (Admin › Import masters) to replace learned and keyword-based values.</p>
        </div>
        <div className="card">
          <h3>Loaded data</h3>
          <div className="kv">
            <div>Round</div>
            <div>{S.meta.round}</div>
            <div>Uploaded</div>
            <div>{S.meta.loadedAt ? new Date(S.meta.loadedAt).toLocaleString() : '—'} by {S.meta.loadedBy}</div>
            <div>Files</div>
            <div className="small">{(S.meta.files || []).join(', ')}</div>
            <div>Rows</div>
            <div>{fmt(S.rows.length)} (incl. Last Round)</div>
            <div>Locked through</div>
            <div>{MONTHS[lp.month]} {lp.year}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChangeLog() {
  const S = useStoreState();
  if (!S.rows.length) return null;
  const log = [...S.log].reverse();
  const shown = log.slice(0, 500);
  const f = (v: unknown) => (typeof v === 'number' ? fmt(v, 3) : v == null ? '' : String(v));
  return (
    <div className="card">
      <h3>
        Change log <span className="muted">{fmt(log.length)} entries{log.length > 500 ? ' · latest 500 shown (export for all)' : ''}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn sm" onClick={() => downloadWorkbook(exportLog(store), `DF_ChangeLog_${stamp()}.xlsx`)}>
          Export log
        </button>
      </h3>
      <div className="scroll" style={{ maxHeight: 'calc(100vh - 260px)' }}>
        <table className="t">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Type</th>
              <th>Customer</th>
              <th>Material</th>
              <th>Field</th>
              <th className="right">Before</th>
              <th className="right">After</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => {
              const r = store.byId(e.rowId);
              return (
                <tr key={e.id}>
                  <td className="nowrap small">{new Date(e.at).toLocaleString()}</td>
                  <td>{e.by}</td>
                  <td><b>{e.type}</b></td>
                  <td>{r?.buyer || ''}</td>
                  <td>{r ? <span className="link" onClick={() => openRowDetails(r.id)}>{r.material}</span> : ''}</td>
                  <td>{e.field || ''}</td>
                  <td className="num">{f(e.before)}</td>
                  <td className="num">{f(e.after)}</td>
                  <td className="small">{e.note || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
