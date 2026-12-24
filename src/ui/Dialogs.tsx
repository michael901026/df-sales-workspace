/** Dialogs: Add row (incl. new item / temp code), Reassign PIC, Paste from Excel, Map temp code. Ported from ui__dialogs.js. */
import { useEffect, useMemo, useState } from 'react';
import { fmt, MONTHS, num, uniqSorted } from '../logic/util';
import * as U from '../logic/units';
import { config } from '../logic/config';
import * as rules from '../logic/rules';
import * as oil from '../logic/oil';
import { store, type Draft } from '../data/store';
import * as V from './viewState';
import { Modal, SelectOther, toast } from './common';
import { openModal, closeModal } from './dialogHost';
import { openRowDetails } from './Grid';
import type { Row } from '../logic/types';

const user = () => store.state.user;
const regionsOf = () => uniqSorted(store.state.rows.map((r) => r.region));
const yearsOf = () => uniqSorted(store.state.rows.map((r) => String(r.year))).map(Number);
const lastYearOf = () => Math.max(...yearsOf());

export function openAddRowDialog(prefill: { region?: string; year?: number; priority?: string; pic?: string; custCode?: string; material?: string } = {}) {
  openModal((close) => <AddRowDialog close={close} prefill={prefill} />);
}
export function openReassignDialog(ids: string[], onDone?: () => void) {
  openModal((close) => (
    <ReassignDialog
      ids={ids}
      close={() => {
        close();
        onDone?.();
      }}
    />
  ));
}
export function openPasteDialog() {
  openModal((close) => <PasteDialog close={close} />);
}
export function openMapTempDialog(tempCode: string) {
  openModal((close) => <MapTempDialog tempCode={tempCode} close={close} />);
}

// =====================================================================================
// ADD ROW
// =====================================================================================
function AddRowDialog({
  close,
  prefill,
}: {
  close: () => void;
  prefill: { region?: string; year?: number; priority?: string; pic?: string; custCode?: string; material?: string };
}) {
  const S = store.state;
  const M = S.masters!;
  const isAdmin = rules.isAdmin(user());
  const regions = regionsOf();
  const years = yearsOf();
  const prios = rules.allowedAddPriorities(user());
  const pics = useMemo(() => {
    const p = M.pics.slice();
    if (!isAdmin && !p.includes(user().name)) p.push(user().name);
    return p;
  }, [M.pics, isAdmin]);
  const O = M.options;

  const [region, setRegion] = useState(prefill.region || V.f.region || regions[0] || '');
  const [year, setYear] = useState(Number(prefill.year || V.f.year || lastYearOf()));
  const [priority, setPriority] = useState(prefill.priority || '5-Forecast');
  const [pic, setPic] = useState(prefill.pic || (isAdmin ? '' : user().name));

  const [custCode, setCustCode] = useState(prefill.custCode || '');
  const [buyer, setBuyer] = useState('');
  const [shipToSel, setShipToSel] = useState('');
  const [shipToCode, setShipToCode] = useState('');
  const [shipTo, setShipTo] = useState('');
  const [zone, setZone] = useState('');
  const [dest, setDest] = useState('');
  const [factory, setFactory] = useState('');

  const [material, setMaterial] = useState(prefill.material || '');
  const [useTemp, setUseTemp] = useState(false);
  const [desc, setDesc] = useState('');
  const [bu, setBu] = useState('');
  const [nw, setNw] = useState('');
  const [pack, setPack] = useState('');
  const [species, setSpecies] = useState('');
  const [style, setStyle] = useState('');
  const [pkg, setPkg] = useState('');
  const [oilType, setOilType] = useState('');
  const [note, setNote] = useState('');
  const [months, setMonths] = useState<string[]>(new Array(12).fill(''));

  const customer = custCode ? M.customers.get(custCode.trim()) : undefined;
  const matCode = material.trim().toUpperCase();
  const matInfo = !useTemp && matCode ? M.materials.get(matCode) : undefined;
  const isNew = useTemp || (!!matCode && !matInfo);

  function onCustomerChange(v: string) {
    setCustCode(v);
    const c = M.customers.get(v.trim());
    if (c) {
      setBuyer(c.buyer || '');
      setZone(c.zone || '');
      setDest(c.dest || '');
      setFactory(c.factory || '');
      const first = [...c.shipTos.keys()][0] || '';
      setShipToSel(first);
      if (!pic && c.defaultPic) setPic(c.defaultPic);
    } else {
      setShipToSel('__other');
    }
  }
  function computeOilSuggestion(code: string, d: string) {
    return oil.suggest(useTemp ? '' : code, d, S.officialOil, S.learnedOil);
  }
  function onMaterialChange(v: string) {
    setMaterial(v);
    const code = v.trim().toUpperCase();
    const mi = M.materials.get(code);
    if (code && !mi) {
      const s = computeOilSuggestion(code, desc);
      if (s.type && !oilType) setOilType(s.type);
    }
  }
  function onDescChange(v: string) {
    setDesc(v);
    if (matCode && !matInfo) {
      const s = computeOilSuggestion(matCode, v);
      if (s.type && !oilType) setOilType(s.type);
    }
  }

  const itemAttrs = (): { nw: number | null; pack: number | null } => (matInfo && !useTemp ? matInfo : { nw: num(nw), pack: num(pack) });
  const conv = V.f.uom === 'tons' || U.canConvert(itemAttrs());

  function readQty(): number[] {
    const it = itemAttrs();
    return months.map((v, m) => {
      const locked = rules.isMonthLocked(year, m);
      const n = num(v);
      if (n == null || locked) return 0;
      return U.toTons(n, V.f.uom, it) || 0;
    });
  }
  const qty = readQty();
  const qtyTotal = qty.reduce((a, b) => a + b, 0);

  const draftKey = () => ({
    region,
    year,
    custCode: custCode.trim(),
    shipToCode: shipToSel === '__other' ? shipToCode.trim() : shipToSel,
    factory: factory.trim(),
    material: useTemp ? '' : matCode,
    priority,
  });
  const dupRow: Row | undefined = custCode.trim() && matCode ? store.findDuplicate(draftKey()) : undefined;

  const custList = useMemo(() => [...M.customers.values()].filter((c) => !region || c.region === region), [M.customers, region]);
  const matList = useMemo(() => {
    const codes = new Set(S.rows.filter((r) => r.region === region).map((r) => r.material));
    return [...M.materials.values()].sort((a, b) => Number(codes.has(b.code)) - Number(codes.has(a.code))).slice(0, 3000);
  }, [M.materials, S.rows, region]);

  function save() {
    try {
      const d = draftKey();
      const errs: string[] = [];
      if (!d.custCode) errs.push('customer code');
      if (!buyer.trim()) errs.push('buyer');
      if (!pic) errs.push('Sales PIC');
      if (!useTemp && !d.material) errs.push('material code');
      const attrs: Partial<Draft> = isNew
        ? { desc: desc.trim(), bu, nw: num(nw), pack: num(pack), species, style: style || 'N/A', pkg, oilType }
        : { desc: matInfo!.desc, bu: matInfo!.bu, nw: matInfo!.nw, pack: matInfo!.pack, species: matInfo!.species, style: matInfo!.style, pkg: matInfo!.pkg, oilType: matInfo!.oilType, oilDigit: matInfo!.oilDigit };
      if (isNew) {
        if (!attrs.desc) errs.push('description');
        if (!attrs.bu) errs.push('BU');
        if (!attrs.species) errs.push('species');
        if (!attrs.pkg) errs.push('packaging');
      }
      if (!qty.some((x) => x > 0)) errs.push('at least one month quantity');
      if (errs.length) {
        toast(`Please fill: ${errs.join(', ')}.`, 'bad');
        return;
      }
      if (dupRow) {
        toast('This row already exists — update the existing row instead.', 'bad');
        return;
      }
      const materialCode = useTemp ? store.nextTempCode() : d.material;
      const resolvedShipTo = shipToSel === '__other' ? shipTo.trim() : customer?.shipTos.get(shipToSel) || '';
      const res = store.addRows([
        {
          region: d.region,
          year: d.year,
          pic,
          priority: d.priority,
          custCode: d.custCode,
          buyer: buyer.trim(),
          zone: zone.trim(),
          dest: dest.trim(),
          factory: d.factory,
          shipToCode: d.shipToCode,
          shipTo: resolvedShipTo,
          material: materialCode,
          ...attrs,
          oilDigit: attrs.oilDigit || (materialCode.length === config.rules.standardCodeLength ? materialCode.slice(5, 8) : ''),
          masterStatus: useTemp ? 'temp' : isNew ? 'unverified' : matInfo!.masterStatus || 'verified',
          qty,
          note: note.trim(),
        },
      ]);
      close();
      toast(`Row added${useTemp ? ` with temporary code ${materialCode}` : ''}${res.pending ? ' — waiting for admin approval' : ''}.`, 'ok');
    } catch (e) {
      const err = e as Error & { userFacing?: boolean };
      toast(err.userFacing ? err.message : `Could not add row: ${err.message}`, 'bad');
      if (!err.userFacing) console.error(err);
    }
  }

  const oilHint = isNew && matCode ? computeOilSuggestion(matCode, desc) : null;

  return (
    <Modal
      title="Add row"
      onClose={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={save}>
            Add row
          </button>
        </>
      }
    >
      <div className="notice info">
        ℹ Enter the customer and material code — known codes fill in the details automatically. If the code is new, fill the item details; it
        will be marked <b>NEW</b> for admin review.
        {rules.needsApproval(user()) ? (
          <>
            {' '}
            Your row will be <b>pending</b> until an admin approves it.
          </>
        ) : null}
      </div>
      <div className="section-title">1 · Where</div>
      <div className="form">
        <div className="field">
          <label>Region</label>
          <select value={region} onChange={(e) => setRegion(e.target.value)}>
            {regions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Year</label>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Priority</label>
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            {prios.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Sales PIC</label>
          <select value={pic} onChange={(e) => setPic(e.target.value)}>
            <option value="">— select —</option>
            {pics.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="section-title">2 · Customer</div>
      <div className="form">
        <div className="field">
          <label>Customer code *</label>
          <input list="dl-cust" autoComplete="off" placeholder="Type code or name" value={custCode} onChange={(e) => onCustomerChange(e.target.value)} />
          <datalist id="dl-cust">
            {custList.map((c) => (
              <option key={c.custCode} value={c.custCode}>
                {c.buyer} · {c.zone}
              </option>
            ))}
          </datalist>
        </div>
        <div className="field">
          <label>Buyer *</label>
          <input value={buyer} onChange={(e) => setBuyer(e.target.value)} />
        </div>
        <div className="field">
          <label>Ship-to</label>
          <select value={shipToSel} onChange={(e) => setShipToSel(e.target.value)}>
            {!customer ? <option value="">— choose customer first —</option> : null}
            {customer &&
              [...customer.shipTos.entries()].map(([k, v]) => (
                <option key={k} value={k}>
                  {v} ({k})
                </option>
              ))}
            <option value="__other">Other ship-to…</option>
          </select>
          {shipToSel === '__other' ? (
            <>
              <input placeholder="Ship-to code" style={{ marginTop: 4 }} value={shipToCode} onChange={(e) => setShipToCode(e.target.value)} />
              <input placeholder="Ship-to name" style={{ marginTop: 4 }} value={shipTo} onChange={(e) => setShipTo(e.target.value)} />
            </>
          ) : null}
        </div>
        <div className="field">
          <label>Zone</label>
          <input list="dl-zone" value={zone} onChange={(e) => setZone(e.target.value)} />
          <datalist id="dl-zone">
            {O.zone.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </div>
        <div className="field">
          <label>End destination</label>
          <input value={dest} onChange={(e) => setDest(e.target.value)} />
        </div>
        <div className="field">
          <label>Factory</label>
          <input list="dl-fac" value={factory} onChange={(e) => setFactory(e.target.value)} />
          <datalist id="dl-fac">
            {O.factory.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </div>
      </div>
      {custCode.trim() ? (
        customer ? (
          <div className="notice ok">✓ Known customer · default PIC {customer.defaultPic || '—'}</div>
        ) : (
          <div className="notice warn">⚠ Customer code not found in the uploaded DF data. Fill buyer, zone and destination; the row will be reviewed.</div>
        )
      ) : null}
      <div className="section-title">3 · Material</div>
      <div className="form">
        <div className="field wide">
          <label>Material code *</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              list="dl-mat"
              autoComplete="off"
              placeholder="Type code or description"
              style={{ flex: 1 }}
              disabled={useTemp}
              value={useTemp ? '' : material}
              onChange={(e) => onMaterialChange(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              title="Use when the code is not created in SAP yet"
              onClick={() => setUseTemp((v) => !v)}
            >
              {useTemp ? 'I have the code' : 'No code yet → temp code'}
            </button>
          </div>
          <datalist id="dl-mat">
            {matList.map((m) => (
              <option key={m.code} value={m.code}>
                {m.desc}
              </option>
            ))}
          </datalist>
        </div>
      </div>
      {useTemp ? (
        <div className="notice warn">⚠ A temporary code will be created. The admin maps it to the real SAP code later and the quantities move across.</div>
      ) : matCode ? (
        matInfo ? (
          <div className="notice ok">
            ✓ {matInfo.desc} · NW {matInfo.nw ?? '—'} g · pack {matInfo.pack ?? '—'} · {matInfo.species} · {matInfo.pkg} · {matInfo.oilType || 'N/A'}
            {matInfo.masterStatus !== 'verified' ? <> · <b>not yet approved</b></> : null}
          </div>
        ) : (
          <div className="notice warn">
            ⚠ <b>{matCode}</b> is not in the master. Fill in the item details below — it will be added as a <b>NEW</b> item for admin review.
            {matCode.length !== config.rules.standardCodeLength ? ` Standard codes have ${config.rules.standardCodeLength} characters; this one has ${matCode.length}.` : ''}
          </div>
        )
      ) : null}
      {isNew ? (
        <div>
          <div className="form">
            <div className="field wide">
              <label>Description *</label>
              <input placeholder="e.g. 307X108 2P 120D170N SJ CH N BR-24" value={desc} onChange={(e) => onDescChange(e.target.value)} />
            </div>
            <div className="field">
              <label>BU *</label>
              <SelectOther list={O.bu} value={bu} onChange={setBu} required />
            </div>
            <div className="field">
              <label>NW (g)</label>
              <input inputMode="decimal" placeholder="needed for cartons/cans" value={nw} onChange={(e) => setNw(e.target.value)} />
            </div>
            <div className="field">
              <label>Pack size</label>
              <input inputMode="numeric" placeholder="cans per carton" value={pack} onChange={(e) => setPack(e.target.value)} />
            </div>
            <div className="field">
              <label>Species *</label>
              <SelectOther list={O.species} value={species} onChange={setSpecies} required />
            </div>
            <div className="field">
              <label>Style</label>
              <SelectOther list={O.style} value={style} onChange={setStyle} />
            </div>
            <div className="field">
              <label>Packaging / can size *</label>
              <SelectOther list={O.pkg} value={pkg} onChange={setPkg} required />
            </div>
            <div className="field">
              <label>Oil type</label>
              <SelectOther list={O.oilType} value={oilType} onChange={setOilType} />
              <span className="small muted">
                {oilHint?.type ? `Suggested from ${oilHint.source}${oilHint.digit ? ` (digit ${oilHint.digit})` : ''} — please confirm` : ''}
              </span>
            </div>
          </div>
        </div>
      ) : null}
      <div className="section-title">
        4 · Quantity
        <select style={{ marginLeft: 8 }} value={V.f.uom} onChange={(e) => V.set({ uom: e.target.value as 'tons' | 'cartons' | 'cans' })}>
          {U.UOMS.map((u) => (
            <option key={u} value={u}>
              {U.LABEL[u]}
            </option>
          ))}
        </select>
      </div>
      <div className="months">
        {MONTHS.map((m, i) => {
          const locked = rules.isMonthLocked(year, i);
          return (
            <div className="field" key={i}>
              <label>{m}-{String(year).slice(2)}</label>
              <input
                inputMode="decimal"
                disabled={locked || !conv}
                title={locked ? 'Locked month' : !conv ? 'Enter NW and pack size, or switch to tons' : ''}
                value={locked ? '' : months[i]}
                onChange={(e) => setMonths((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))}
              />
            </div>
          );
        })}
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>
        {!conv ? (
          <span style={{ color: 'var(--bad)' }}>Enter NW and pack size to use cartons or cans, or switch to tons.</span>
        ) : (
          `Total: ${fmt(qtyTotal, 3)} tons${U.canConvert(itemAttrs()) ? ` · ${fmt(U.fromTons(qtyTotal, 'cartons', itemAttrs()), 1)} cartons · ${fmt(U.fromTons(qtyTotal, 'cans', itemAttrs()), 0)} cans` : ''}`
        )}
      </div>
      {dupRow ? (
        <div className="notice bad">
          ⛔ This customer / ship-to / factory / material / priority already exists (PIC {dupRow.pic}). Update that row instead.{' '}
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              close();
              openRowDetails(dupRow.id);
            }}
          >
            Open existing row
          </button>
        </div>
      ) : null}
      <div className="form" style={{ marginTop: 10 }}>
        <div className="field wide">
          <label>Note (optional)</label>
          <input placeholder="e.g. missed in consolidation, customer PO expected in March" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

// =====================================================================================
// REASSIGN PIC
// =====================================================================================
function ReassignDialog({ ids, close }: { ids: string[]; close: () => void }) {
  const rows = ids.map((id) => store.byId(id)).filter((r): r is Row => !!r && rules.canReassignPic(user(), r));
  const isAdmin = rules.isAdmin(user());
  const [pic, setPic] = useState('');
  const [reason, setReason] = useState('');
  const [all, setAll] = useState(false);
  const [remember, setRemember] = useState(true);

  useEffect(() => {
    if (!rows.length) {
      toast('Select rows you are allowed to change (your own rows, not Last Round).', 'bad');
      close();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!rows.length) return null;
  const custs = uniqSorted(rows.map((r) => r.custCode));
  const sameCust = store.state.rows.filter(
    (r) => custs.includes(r.custCode) && !ids.includes(r.id) && r.status !== 'rejected' && r.priority !== config.rules.lastRoundLabel && r.region === rows[0].region && rules.canReassignPic(user(), r)
  );
  const curPics = uniqSorted(rows.map((r) => r.pic));
  const needsApproval = rules.needsApproval(user());
  const picList = store.state.masters!.pics;

  function save() {
    try {
      if (!pic) {
        toast('Choose the new Sales PIC.', 'bad');
        return;
      }
      const target = rows.map((r) => r.id).concat(all ? sameCust.map((r) => r.id) : []);
      const res = store.reassignPic(target, pic, { reason: reason.trim(), remember });
      close();
      toast(res.pending ? `PIC change requested for ${res.changed} row(s).` : `PIC changed on ${res.changed} row(s).`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  return (
    <Modal
      title="Reassign Sales PIC"
      narrow
      onClose={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={save}>
            {needsApproval ? 'Send request' : 'Change PIC'}
          </button>
        </>
      }
    >
      <p>
        <b>{rows.length}</b> row(s) · {custs.length} customer(s) · current PIC: {curPics.join(', ')}
      </p>
      <div className="form">
        <div className="field wide">
          <label>New Sales PIC</label>
          {isAdmin ? (
            <SelectOther list={picList} value={pic} onChange={setPic} required />
          ) : (
            <select value={pic} onChange={(e) => setPic(e.target.value)}>
              <option value="">— select —</option>
              {picList.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="field wide">
          <label>Reason</label>
          <input placeholder="e.g. customer moved to Park from Q1" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
      {sameCust.length ? (
        <label className="small" style={{ display: 'block', marginTop: 10 }}>
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Also change the other <b>{sameCust.length}</b> row(s) of
          the same customer(s)
        </label>
      ) : null}
      <label className="small" style={{ display: 'block', marginTop: 6 }}>
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember for future uploads (customer → PIC),
        so this fix is applied automatically next round
      </label>
      {needsApproval ? <div className="notice info" style={{ marginTop: 10 }}>ℹ Your request goes to the admin for approval. The row keeps the current PIC until then.</div> : null}
    </Modal>
  );
}

// =====================================================================================
// PASTE FROM EXCEL
// =====================================================================================
interface PasteLine {
  n: number;
  cust: string;
  mat: string;
  prio: string;
  ok: boolean;
  msg: string;
}
interface PastePlan {
  error?: string;
  lines: PasteLine[];
  changes: Array<{ id: string; m: number; tons: number }>;
  adds: Draft[];
  counts: { update: number; add: number; skip: number };
}

/** Pure planning step for paste (no state changes) — easy to test. Ported from ui__dialogs.js buildPastePlan. */
export function buildPastePlan(textData: string, region: string, year: number, uom: 'tons' | 'cartons' | 'cans', addNew: boolean): PastePlan {
  const lines = textData.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lines.length < 2) return { error: 'Paste the header row plus at least one data row.', lines: [], changes: [], adds: [], counts: { update: 0, add: 0, skip: 0 } };
  const head = lines[0].split('\t').map((h) => h.trim().toLowerCase());
  const col = (names: string[]) => head.findIndex((h) => names.includes(h));
  const ci = { cust: col(['customer code', 'customer']), mat: col(['material code', 'material']), prio: col(['priority']), ship: col(['ship to name code', 'ship-to code', 'ship to code']), fac: col(['factory']) };
  const empty = { lines: [], changes: [], adds: [], counts: { update: 0, add: 0, skip: 0 } };
  if (ci.cust < 0 || ci.mat < 0 || ci.prio < 0) return { error: 'Header must include Customer Code, Material Code and Priority.', ...empty };
  const monthCols = MONTHS.map((m) => head.findIndex((h) => h.startsWith(m.toLowerCase())));
  if (monthCols.every((x) => x < 0)) return { error: 'No month columns found (Jan … Dec).', ...empty };
  const S = store.state;
  const out: PastePlan = { lines: [], changes: [], adds: [], counts: { update: 0, add: 0, skip: 0 } };
  lines.slice(1).forEach((line, k) => {
    const c = line.split('\t');
    const g = (i: number) => (i >= 0 ? (c[i] || '').trim() : '');
    const cust = g(ci.cust);
    const mat = g(ci.mat).toUpperCase();
    const prio = g(ci.prio);
    const ship = g(ci.ship);
    const fac = g(ci.fac);
    const L: PasteLine = { n: k + 2, cust, mat, prio, ok: false, msg: '' };
    out.lines.push(L);
    const vals = monthCols.map((i) => (i < 0 ? null : num(g(i))));
    const matches = S.rows.filter(
      (r) => r.region === region && r.year === year && r.custCode === cust && r.material === mat && r.priority === prio && r.status !== 'rejected' && (!ship || r.shipToCode === ship) && (!fac || r.factory === fac)
    );
    if (matches.length > 1) {
      L.msg = 'More than one row matches — add the Ship to name code and/or Factory column';
      out.counts.skip++;
      return;
    }
    if (matches.length === 1) {
      const r = matches[0];
      let n = 0;
      const locked: string[] = [];
      vals.forEach((v, m) => {
        if (v == null) return;
        const chk = rules.canEditQty(user(), r, m);
        if (!chk.ok) {
          if (Math.abs((U.fromTons(r.qty[m], uom, r) || 0) - v) > 1e-6) locked.push(MONTHS[m]);
          return;
        }
        const tons = U.toTons(v, uom, r);
        if (tons == null) {
          locked.push(MONTHS[m] + ' (no NW/pack)');
          return;
        }
        if (Math.abs(tons - r.qty[m]) > 1e-9) {
          out.changes.push({ id: r.id, m, tons });
          n++;
        }
      });
      L.ok = n > 0;
      L.msg = `${n} month(s) changed${locked.length ? ` · not editable: ${locked.join(', ')}` : ''}`;
      if (n) out.counts.update++;
      else out.counts.skip++;
      return;
    }
    const mi = S.masters!.materials.get(mat);
    const cu = S.masters!.customers.get(cust);
    if (!addNew) {
      L.msg = 'No matching row (tick "Add … as new rows" to add it)';
      out.counts.skip++;
      return;
    }
    if (!mi) {
      L.msg = 'Material not in master — use Add row for new items';
      out.counts.skip++;
      return;
    }
    if (!cu) {
      L.msg = 'Customer not found — use Add row';
      out.counts.skip++;
      return;
    }
    if (!rules.allowedAddPriorities(user()).includes(prio)) {
      L.msg = `You cannot add ${prio} rows`;
      out.counts.skip++;
      return;
    }
    const qty = vals.map((v, m) => (v == null || rules.isMonthLocked(year, m) ? 0 : U.toTons(v, uom, mi) || 0));
    const shipTo = ship || [...cu.shipTos.keys()][0] || '';
    out.adds.push({
      region,
      year,
      priority: prio,
      pic: rules.isAdmin(user()) ? cu.defaultPic || user().name : user().name,
      custCode: cust,
      buyer: cu.buyer,
      zone: cu.zone,
      dest: cu.dest,
      factory: fac || cu.factory,
      shipToCode: shipTo,
      shipTo: cu.shipTos.get(shipTo) || '',
      material: mat,
      desc: mi.desc,
      nw: mi.nw,
      pack: mi.pack,
      bu: mi.bu,
      species: mi.species,
      style: mi.style,
      pkg: mi.pkg,
      oilType: mi.oilType,
      oilDigit: mi.oilDigit,
      masterStatus: mi.masterStatus || 'verified',
      qty,
      note: 'Added via paste',
    });
    L.ok = true;
    L.msg = 'New row will be added';
    out.counts.add++;
  });
  return out;
}

function PasteDialog({ close }: { close: () => void }) {
  const regions = regionsOf();
  const years = yearsOf();
  const [region, setRegion] = useState(V.f.region || regions[0] || '');
  const [year, setYear] = useState(V.f.year || String(lastYearOf()));
  const [uom, setUom] = useState<'tons' | 'cartons' | 'cans'>(V.f.uom);
  const [data, setData] = useState('');
  const [addNew, setAddNew] = useState(false);
  const [plan, setPlan] = useState<PastePlan | null>(null);

  function preview() {
    setPlan(buildPastePlan(data, region, Number(year), uom, addNew));
  }
  function apply() {
    if (!plan) return;
    try {
      let applied = 0;
      let rejected: Array<{ reason: string }> = [];
      if (plan.changes.length) {
        const r = store.setQty(plan.changes, { uom, source: 'paste' });
        applied = r.applied;
        rejected = r.rejected;
      }
      let added = 0;
      if (plan.adds.length) added = store.addRows(plan.adds).created;
      close();
      toast(`Paste applied: ${applied} cell(s) updated, ${added} row(s) added${rejected.length ? `, ${rejected.length} cell(s) refused (${rejected[0].reason})` : ''}.`, rejected.length ? 'warn' : 'ok', 6000);
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  return (
    <Modal
      title="Paste from Excel"
      onClose={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={preview}>
            Preview
          </button>
          <button type="button" className="btn primary" disabled={!plan || !(plan.changes.length || plan.adds.length)} onClick={apply}>
            Apply
          </button>
        </>
      }
    >
      <div className="notice info">
        ℹ Copy from Excel <b>with the header row</b>. Required columns: <b>Customer Code</b>, <b>Material Code</b>, <b>Priority</b>, and month
        columns (Jan … Dec). Optional: <b>Ship to name code</b>, <b>Factory</b> (needed when the same item is planned in two factories). Values are
        read in the unit you choose below.
      </div>
      <div className="form">
        <div className="field">
          <label>Region</label>
          <select value={region} onChange={(e) => setRegion(e.target.value)}>
            {regions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Year</label>
          <select value={year} onChange={(e) => setYear(e.target.value)}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Unit of pasted values</label>
          <select value={uom} onChange={(e) => setUom(e.target.value as 'tons' | 'cartons' | 'cans')}>
            {U.UOMS.map((u) => (
              <option key={u} value={u}>
                {U.LABEL[u]}
              </option>
            ))}
          </select>
        </div>
        <div className="field wide">
          <label>Paste here</label>
          <textarea rows={8} placeholder={'Customer Code\tMaterial Code\tPriority\tJan\tFeb …'} value={data} onChange={(e) => setData(e.target.value)} />
        </div>
      </div>
      <label className="small">
        <input type="checkbox" checked={addNew} onChange={(e) => setAddNew(e.target.checked)} /> Add lines that don't match an existing row as{' '}
        <b>new rows</b> (material must be in the master)
      </label>
      <div style={{ marginTop: 10 }}>
        {plan?.error ? (
          <div className="notice bad">{plan.error}</div>
        ) : plan ? (
          <>
            <div className={`notice ${plan.counts.update + plan.counts.add ? 'ok' : 'warn'}`}>
              {plan.counts.update} row(s) to update ({plan.changes.length} cells) · {plan.counts.add} new row(s) · {plan.counts.skip} skipped
            </div>
            <div className="scroll">
              <table className="t">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Customer</th>
                    <th>Material</th>
                    <th>Priority</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.lines.map((l) => (
                    <tr key={l.n}>
                      <td>{l.n}</td>
                      <td>{l.cust}</td>
                      <td>{l.mat}</td>
                      <td>{l.prio}</td>
                      <td>
                        {l.ok ? '✓ ' : '✕ '}
                        {l.msg}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

// =====================================================================================
// MAP TEMP CODE (admin)
// =====================================================================================
function MapTempDialog({ tempCode, close }: { tempCode: string; close: () => void }) {
  const M = store.state.masters!;
  const [real, setReal] = useState('');
  const match = M.materials.get(real.trim().toUpperCase());

  function save() {
    try {
      const r = store.mapTempCode(tempCode, real);
      close();
      toast(`${tempCode} mapped on ${r.count} row(s).`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  return (
    <Modal
      title="Map temporary code"
      narrow
      onClose={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={save}>
            Map code
          </button>
        </>
      }
    >
      <p>
        Replace <b>{tempCode}</b> with the real SAP material code. All rows using the temporary code are updated.
      </p>
      <div className="field">
        <label>Real material code</label>
        <input list="dl-real" autoComplete="off" value={real} onChange={(e) => setReal(e.target.value)} />
        <datalist id="dl-real">
          {[...M.materials.values()].slice(0, 3000).map((m) => (
            <option key={m.code} value={m.code}>
              {m.desc}
            </option>
          ))}
        </datalist>
      </div>
      <div className="small" style={{ marginTop: 6 }}>
        {match ? `✓ In master: ${match.desc}. Item details will be taken from the master.` : real ? 'Not in master: the entered details are kept and the item stays NEW until approved.' : ''}
      </div>
    </Modal>
  );
}

export { closeModal };
