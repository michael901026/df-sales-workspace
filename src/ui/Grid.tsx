/** Data-entry grid with windowed rendering (renders only visible rows). Ported from ui__grid.js. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fmt, MONTHS } from '../logic/util';
import * as U from '../logic/units';
import { config } from '../logic/config';
import * as rules from '../logic/rules';
import { store } from '../data/store';
import { useStoreState, getStoreVersion } from '../data/useStore';
import * as V from './viewState';
import { toast, Drawer } from './common';
import { openDrawer } from './dialogHost';
import { openAddRowDialog, openReassignDialog, openPasteDialog } from './Dialogs';
import type { Row, User } from '../logic/types';

const ROW_H = 30;
interface Col {
  key: string;
  w: number;
  label: string;
  stk?: boolean;
  sort?: boolean;
  month?: number;
}
const COLS: Col[] = [
  { key: 'sel', w: 34, label: '', stk: true },
  { key: 'flags', w: 96, label: 'Status', stk: true },
  { key: 'buyer', w: 190, label: 'Customer', sort: true, stk: true },
  { key: 'material', w: 168, label: 'Material', sort: true, stk: true },
  { key: 'region', w: 64, label: 'Region', sort: true },
  { key: 'pic', w: 160, label: 'Sales PIC', sort: true },
  { key: 'priority', w: 128, label: 'Priority', sort: true },
  { key: 'shipTo', w: 160, label: 'Ship-to', sort: true },
  { key: 'desc', w: 240, label: 'Description', sort: true },
  { key: 'pkg', w: 118, label: 'Packaging', sort: true },
  { key: 'oilType', w: 112, label: 'Oil type', sort: true },
  ...MONTHS.map((m, i) => ({ key: `m${i}`, w: 80, label: m, month: i, sort: true })),
  { key: 'total', w: 92, label: 'Total', sort: true },
];
const TEMPLATE = COLS.map((c) => `${c.w}px`).join(' ');
const WIDTH = COLS.reduce((a, c) => a + c.w, 0);
const lastStkIdx = COLS.map((c) => !!c.stk).lastIndexOf(true);
function stickyStyle(i: number): { className: string; left: number } | null {
  if (!COLS[i].stk) return null;
  let left = 0;
  for (let j = 0; j < i; j++) if (COLS[j].stk) left += COLS[j].w;
  return { className: i === lastStkIdx ? 'stk stk-last' : 'stk', left };
}

const val = (r: Row, m: number) => U.fromTons(r.qty[m], V.f.uom, r);
const rowTotal = (r: Row): number | null => {
  if (V.f.uom !== 'tons' && !U.canConvert(r)) return null;
  return r.qty.reduce((a, t) => a + (U.fromTons(t, V.f.uom, r) || 0), 0);
};
const anyEditable = (user: User, r: Row) => MONTHS.some((_, m) => rules.canEditQty(user, r, m).ok);

export function Grid() {
  const S = useStoreState();
  const f = V.useViewState();
  const [sort, setSort] = useState<{ key: string | null; dir: number }>({ key: null, dir: 1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ id: string; m: number } | null>(null);
  const [editVal, setEditVal] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);
  const inputRef = useRef<HTMLInputElement>(null);

  const user = S.user;

  const list = useMemo(() => {
    let l = V.rows();
    if (f.editableOnly) l = l.filter((r) => anyEditable(user, r));
    if (sort.key) {
      const c = COLS.find((x) => x.key === sort.key)!;
      const get = c.month != null ? (r: Row) => r.qty[c.month!] : c.key === 'total' ? (r: Row) => r.qty.reduce((a, b) => a + b, 0) : (r: Row) => ((r as unknown as Record<string, unknown>)[c.key] || '').toString().toLowerCase();
      l = [...l].sort((a, b) => {
        const x = get(a);
        const y = get(b);
        return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
      });
    }
    return l;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getStoreVersion(), V.getViewVersion(), sort]);

  useEffect(() => {
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => store.byId(id)));
      return next.size === prev.size ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getStoreVersion()]);

  useEffect(() => {
    if (!containerRef.current) return;
    setViewportH(containerRef.current.clientHeight);
    const onResize = () => containerRef.current && setViewportH(containerRef.current.clientHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  if (!S.rows.length) return null;

  const dp = U.DP[f.uom];
  const monthTotals = MONTHS.map((_, m) => list.reduce((a, r) => a + (val(r, m) || 0), 0));
  const grand = monthTotals.reduce((a, b) => a + b, 0);
  const isAdmin = rules.isAdmin(user);
  const summary = store.changeSummary();

  const headH = 34;
  const top = Math.max(0, scrollTop - headH);
  const start = Math.max(0, Math.floor(top / ROW_H) - 10);
  const end = Math.min(list.length, Math.ceil((top + viewportH) / ROW_H) + 10);

  function startEdit(id: string, m: number) {
    const r = store.byId(id);
    if (!r || !rules.canEditQty(user, r, m).ok || val(r, m) == null) return;
    const v = val(r, m);
    setEditVal(v ? String(+v.toFixed(f.uom === 'tons' ? 4 : 3)) : '');
    setEditing({ id, m });
  }
  function commit(cancel: boolean, move?: 'up' | 'down' | 'left' | 'right') {
    if (!editing) return;
    const { id, m } = editing;
    const raw = cancel ? null : editVal.trim().replace(/,/g, '');
    setEditing(null);
    if (!cancel && raw != null) {
      const n = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(n) || n < 0) toast('Enter a number of zero or more.', 'bad');
      else {
        const r = store.byId(id);
        const tons = U.toTons(n, f.uom, r) ?? 0;
        const res = store.setQty([{ id, m, tons }], { uom: f.uom });
        if (res.rejected.length) toast(res.rejected[0].reason, 'bad');
        else if (f.uom === 'cans' && U.isPartialCarton(tons, r)) {
          toast(`${fmt(n)} cans = ${fmt(U.fromTons(tons, 'cartons', r), 2)} cartons (pack ${r?.pack}). That isn't a whole number of cartons — please check.`, 'warn', 6000);
        }
      }
    }
    if (move) setTimeout(() => moveFrom(id, m, move), 0);
  }
  function moveFrom(id: string, m: number, dir: 'up' | 'down' | 'left' | 'right') {
    let idx = list.findIndex((r) => r.id === id);
    let mm = m;
    for (let guard = 0; guard < 400; guard++) {
      if (dir === 'down') idx++;
      else if (dir === 'up') idx--;
      else if (dir === 'right') {
        mm++;
        if (mm > 11) {
          mm = 0;
          idx++;
        }
      } else {
        mm--;
        if (mm < 0) {
          mm = 11;
          idx--;
        }
      }
      if (idx < 0 || idx >= list.length) return;
      const r = list[idx];
      if (rules.canEditQty(user, r, mm).ok && val(r, mm) != null) {
        const y = idx * ROW_H;
        const el = containerRef.current;
        if (el && (y < el.scrollTop || y > el.scrollTop + el.clientHeight - 80)) {
          el.scrollTop = y - 100;
          setScrollTop(el.scrollTop);
        }
        startEdit(r.id, mm);
        return;
      }
    }
  }

  function flags(r: Row): ReactNode[] {
    const t: ReactNode[] = [];
    const s = summary.get(r.id);
    if (r.masterStatus === 'temp') t.push(<span key="temp" className="tag t-temp" title="Temporary code — waiting for the real material code">TEMP</span>);
    else if (r.masterStatus === 'unverified') t.push(<span key="new" className="tag t-new" title="Code not in master — waiting for admin review">NEW</span>);
    if (r.origin === 'added') t.push(<span key="add" className="tag t-add" title="Row added in the workspace">ADD</span>);
    if (r.status === 'pending') t.push(<span key="pend" className="tag t-pend" title="Waiting for approval">PEND</span>);
    if (r.pendingPic) t.push(<span key="picq" className="tag t-pend" title={`PIC change requested: ${r.pic} → ${r.pendingPic.to}`}>PIC?</span>);
    if (s && (s.types.has('PIC_CHANGE') || s.types.has('PIC_AUTO'))) t.push(<span key="pic" className="tag t-pic" title="Sales PIC was changed">PIC</span>);
    if (r.verifySap) t.push(<span key="sap" className="tag t-sap" title="Check against SAP">SAP</span>);
    if (s && s.types.has('QTY')) t.push(<span key="edit" className="tag t-edit" title="Quantity changed in this round">EDIT</span>);
    return t;
  }

  function toggleSort(key: string) {
    setSort((prev) => (prev.key === key ? { key, dir: -prev.dir } : { key, dir: key.startsWith('m') || key === 'total' ? -1 : 1 }));
  }

  return (
    <div>
      <div className="toolbar">
        <button type="button" className="btn primary" onClick={() => openAddRowDialog()}>
          ＋ Add row
        </button>
        <button type="button" className="btn" disabled={!selected.size} onClick={() => openReassignDialog([...selected], () => setSelected(new Set()))}>
          Reassign PIC{selected.size ? ` (${selected.size})` : ''}
        </button>
        <button type="button" className="btn" onClick={() => openPasteDialog()}>
          Paste from Excel
        </button>
        <button
          type="button"
          className="btn"
          disabled={!store.canUndo()}
          title="Undo last change (Ctrl+Z)"
          onClick={() => {
            const l = store.undo();
            if (l) toast(`Undone: ${l}`);
          }}
        >
          ↶ Undo
        </button>
        <label className="small nowrap">
          <input type="checkbox" checked={f.editableOnly} onChange={(e) => V.set({ editableOnly: e.target.checked })} /> Only rows I can edit
        </label>
        <span className="sp" />
        <span className="small muted">
          {fmt(list.length)} rows · total {fmt(grand, dp)} {U.LABEL[f.uom].toLowerCase()}
          {isAdmin ? '' : (
            <>
              {' '}
              · editing as <b>{user.name}</b>
            </>
          )}
        </span>
      </div>
      <div className="small muted" style={{ marginBottom: 6 }}>
        Yellow = editable · bold = changed · grey = locked. Click a cell, type, then Enter (down) or Tab (right). Click a material code to see
        all three units and the history.
      </div>
      <div
        className="dg"
        id="dg"
        tabIndex={-1}
        ref={containerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <div className="dg-head" style={{ gridTemplateColumns: TEMPLATE, width: WIDTH }}>
          {COLS.map((c, i) => {
            const sk = stickyStyle(i);
            if (c.key === 'sel') {
              return (
                <div key={c.key} className={sk?.className} style={sk ? { left: sk.left } : undefined}>
                  <input
                    type="checkbox"
                    aria-label="Select all rows"
                    checked={list.length > 0 && list.every((r) => selected.has(r.id))}
                    onChange={(e) => setSelected(e.target.checked ? new Set(list.map((r) => r.id)) : new Set())}
                  />
                </div>
              );
            }
            return (
              <div
                key={c.key}
                className={`${c.month != null || c.key === 'total' ? 'c-num' : ''} ${sk?.className || ''}`}
                style={{ ...(sk ? { left: sk.left } : {}), cursor: c.sort ? 'pointer' : undefined }}
                title={c.month != null ? `Month total: ${fmt(monthTotals[c.month], dp)}` : undefined}
                onClick={() => c.sort && toggleSort(c.key)}
              >
                {c.label}
                {sort.key === c.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}
              </div>
            );
          })}
        </div>
        <div className="dg-inner" style={{ height: list.length * ROW_H, width: WIDTH, position: 'relative' }}>
          {list.slice(start, end).map((r, idx) => {
            const i = start + idx;
            const lr = r.priority === config.rules.lastRoundLabel;
            const cls = ['dg-row', selected.has(r.id) ? 'sel' : '', lr ? 'lr' : '', r.status === 'rejected' ? 'rejected' : ''].filter(Boolean).join(' ');
            return (
              <div key={r.id} className={cls} style={{ top: i * ROW_H, gridTemplateColumns: TEMPLATE, width: WIDTH }}>
                {COLS.map((c, ci) => {
                  const sk = stickyStyle(ci);
                  const skStyle = sk ? { left: sk.left } : undefined;
                  if (c.key === 'sel') {
                    return (
                      <div key={c.key} className={sk?.className} style={skStyle}>
                        <input
                          type="checkbox"
                          aria-label="Select row"
                          checked={selected.has(r.id)}
                          onChange={(e) =>
                            setSelected((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(r.id);
                              else next.delete(r.id);
                              return next;
                            })
                          }
                        />
                      </div>
                    );
                  }
                  if (c.key === 'flags') return <div key={c.key} className={sk?.className} style={skStyle}>{flags(r)}</div>;
                  if (c.key === 'buyer')
                    return (
                      <div key={c.key} className={sk?.className} style={skStyle} title={`${r.buyer} (${r.custCode})`}>
                        {r.buyer}
                      </div>
                    );
                  if (c.key === 'material')
                    return (
                      <div key={c.key} className={sk?.className} style={skStyle}>
                        <span className="link" title={`Open details: ${r.desc}`} onClick={() => openRowDetails(r.id)}>
                          {r.material}
                        </span>
                      </div>
                    );
                  if (c.key === 'region') return <div key={c.key}>{r.region}</div>;
                  if (c.key === 'pic') return <div key={c.key} title={r.pic}>{r.pic}</div>;
                  if (c.key === 'priority') return <div key={c.key}>{r.priority}</div>;
                  if (c.key === 'shipTo') return <div key={c.key} title={r.shipTo}>{r.shipTo}</div>;
                  if (c.key === 'desc') return <div key={c.key} title={r.desc}>{r.desc}</div>;
                  if (c.key === 'pkg') return <div key={c.key} title={r.pkg}>{r.pkg}</div>;
                  if (c.key === 'oilType')
                    return (
                      <div key={c.key} title={`${r.oilType} (source: ${r.oilSource})`}>
                        {r.oilType}
                      </div>
                    );
                  if (c.month != null) {
                    const m = c.month;
                    const v = val(r, m);
                    const chk = rules.canEditQty(user, r, m);
                    const edited = r.base != null && Math.abs((r.base[m] || 0) - (r.qty[m] || 0)) > 1e-9;
                    const convertible = v != null;
                    const isEditing = editing && editing.id === r.id && editing.m === m;
                    const cls2 = ['c-num', !convertible ? 'c-lock' : chk.ok ? 'c-edit' : 'c-lock', edited ? 'c-edited' : ''].filter(Boolean).join(' ');
                    const title = !convertible ? 'No NW / pack size — switch to Tons' : chk.ok ? 'Click to edit' : chk.reason;
                    if (isEditing) {
                      return (
                        <div key={c.key} className={cls2}>
                          <input
                            ref={inputRef}
                            className="cell"
                            inputMode="decimal"
                            aria-label={`${MONTHS[m]} quantity`}
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onBlur={() => commit(false)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commit(false, e.shiftKey ? 'up' : 'down');
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                commit(false, e.shiftKey ? 'left' : 'right');
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                commit(true);
                              }
                            }}
                          />
                        </div>
                      );
                    }
                    return (
                      <div
                        key={c.key}
                        className={cls2}
                        title={title}
                        tabIndex={chk.ok && convertible ? 0 : undefined}
                        onClick={() => chk.ok && convertible && startEdit(r.id, m)}
                        onKeyDown={(e) => {
                          if (chk.ok && convertible && (e.key === 'Enter' || /^[0-9.]$/.test(e.key))) {
                            e.preventDefault();
                            startEdit(r.id, m);
                          }
                        }}
                      >
                        {convertible ? (v ? fmt(v, dp) : '') : '—'}
                      </div>
                    );
                  }
                  if (c.key === 'total') {
                    const tot = rowTotal(r);
                    return (
                      <div key={c.key} className="c-num c-total">
                        {tot == null ? '—' : fmt(tot, dp)}
                      </div>
                    );
                  }
                  return <div key={c.key} />;
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function RowDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const r = store.byId(id);
  if (!r) return null;
  const log = store.state.log.filter((e) => e.rowId === id).slice().reverse();
  const conv = U.canConvert(r);
  const fmtLog = (v: unknown) => (typeof v === 'number' ? fmt(v, 3) : v == null ? '' : String(v));
  return (
    <Drawer>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, color: 'var(--navy)' }}>{r.material}</h3>
        <button type="button" className="btn ghost" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <p className="muted" style={{ margin: '4px 0 12px' }}>{r.desc}</p>
      <div className="kv">
        <div>Customer</div>
        <div>{r.buyer} ({r.custCode})</div>
        <div>Ship-to</div>
        <div>{r.shipTo} {r.shipToCode ? `(${r.shipToCode})` : ''}</div>
        <div>Sales PIC</div>
        <div>
          {r.pic}
          {r.pendingPic ? <span className="tag t-pend"> → {r.pendingPic.to} pending</span> : null}
        </div>
        <div>Priority</div>
        <div>{r.priority}</div>
        <div>Region / Zone</div>
        <div>{r.region} / {r.zone} · {r.dest}</div>
        <div>Factory · BU</div>
        <div>{r.factory} · {r.bu}</div>
        <div>NW · Pack</div>
        <div>{r.nw ?? '—'} g · {r.pack ?? '—'}</div>
        <div>Species · Style</div>
        <div>{r.species} · {r.style}</div>
        <div>Packaging</div>
        <div>{r.pkg}</div>
        <div>Oil type</div>
        <div>
          {r.oilType} <span className="muted small">({r.oilSource}{r.oilDigit ? `, digit ${r.oilDigit}` : ''})</span>
        </div>
        <div>Master status</div>
        <div>{r.masterStatus}</div>
        <div>Row ID</div>
        <div className="small">{r.id}</div>
      </div>
      <div style={{ margin: '12px 0' }}>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            onClose();
            openReassignDialog([id]);
          }}
        >
          Reassign PIC
        </button>
      </div>
      <h4 style={{ margin: '12px 0 6px' }}>Quantities in all units</h4>
      {conv ? null : <div className="notice warn">No NW / pack size: only tons are available.</div>}
      <table className="t">
        <thead>
          <tr>
            <th>Month</th>
            <th style={{ textAlign: 'right' }}>Tons</th>
            <th style={{ textAlign: 'right' }}>Cartons</th>
            <th style={{ textAlign: 'right' }}>Cans</th>
          </tr>
        </thead>
        <tbody>
          {r.qty.map((t, m) => (
            <tr key={m}>
              <td>
                {MONTHS[m]}-{String(r.year).slice(2)}
                {rules.isMonthLocked(r.year, m) ? <span className="muted small"> locked</span> : null}
              </td>
              <td className="num">{fmt(t, 3)}</td>
              <td className="num">{conv ? fmt(U.fromTons(t, 'cartons', r), 2) : '—'}</td>
              <td className="num">{conv ? fmt(U.fromTons(t, 'cans', r), 0) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4 style={{ margin: '16px 0 6px' }}>History</h4>
      {log.length ? (
        <table className="t">
          <tbody>
            {log.map((e) => (
              <tr key={e.id}>
                <td className="small nowrap">{new Date(e.at).toLocaleString()}</td>
                <td className="small">{e.by}</td>
                <td className="small">
                  <b>{e.type}</b> {e.field || ''}: {fmtLog(e.before)} → {fmtLog(e.after)}
                  {e.note ? <div className="muted">{e.note}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No changes yet.</p>
      )}
    </Drawer>
  );
}

export function openRowDetails(id: string) {
  openDrawer((close) => <RowDetails id={id} onClose={close} />);
}
