/** Dashboard: KPIs + cross-filtering charts. Ported from ui__dashboard.js. */
import { compact, fmt, MONTHS } from '../logic/util';
import * as U from '../logic/units';
import { config } from '../logic/config';
import { useStoreState } from '../data/useStore';
import * as V from './viewState';
import { HBar, Monthly, PALETTE, type MonthlySeries } from './charts';
import type { Row, Uom } from '../logic/types';

const CHARTS: Array<[keyof Row & string, string, string]> = [
  ['oilType', 'Oil type', '#d08c1f'],
  ['species', 'Fish species', '#1f4e9c'],
  ['pkg', 'Packaging / can size', '#22a39f'],
  ['style', 'Style', '#8e6bd6'],
  ['pic', 'Sales PIC', '#3d8bd9'],
  ['zone', 'Zone', '#5aa469'],
  ['buyer', 'Top customers', '#3a506b'],
  ['bu', 'BU', '#d1495b'],
];

function monthVals(r: Row, uom: Uom): number[] | null {
  if (uom === 'tons') return r.qty;
  if (!U.canConvert(r)) return null;
  return r.qty.map((t) => U.fromTons(t, uom, r) ?? 0);
}

export function Dashboard() {
  const S = useStoreState();
  const f = V.useViewState();
  if (!S.rows.length) return null;
  const uom = f.uom;
  const unit = U.LABEL[uom];
  const rows = V.rows();
  const lr = V.lastRoundRows();

  let excludedTons = 0;
  let excludedRows = 0;
  const totals = new Map<Row, number>();
  const monthByPrio = new Map<string, number[]>();
  const lrMonths = new Array(12).fill(0);
  let total = 0;
  let fcst = 0;
  for (const r of rows) {
    const mv = monthVals(r, uom);
    if (!mv) {
      excludedRows++;
      excludedTons += r.qty.reduce((a, b) => a + b, 0);
      continue;
    }
    const t = mv.reduce((a, b) => a + (b || 0), 0);
    totals.set(r, t);
    total += t;
    if (r.priority.startsWith('4') || r.priority.startsWith('5')) fcst += t;
    if (!monthByPrio.has(r.priority)) monthByPrio.set(r.priority, new Array(12).fill(0));
    const arr = monthByPrio.get(r.priority)!;
    mv.forEach((v, i) => {
      arr[i] += v || 0;
    });
  }
  let lrTotal = 0;
  for (const r of lr) {
    const mv = monthVals(r, uom);
    if (!mv) continue;
    mv.forEach((v, i) => {
      lrMonths[i] += v || 0;
      lrTotal += v || 0;
    });
  }
  const diff = total - lrTotal;
  const pct = lrTotal ? (diff / lrTotal) * 100 : null;
  const added = rows.filter((r) => r.origin === 'added').length;
  const attention = rows.filter((r) => r.status === 'pending' || r.pendingPic || r.masterStatus !== 'verified' || r.verifySap).length;
  const yy = f.year ? String(f.year).slice(2) : '';

  const order = config.priorities;
  const series: MonthlySeries[] = order
    .filter((p) => monthByPrio.has(p.key))
    .map((p) => ({ key: p.key, color: p.color, values: monthByPrio.get(p.key)! }));
  [...monthByPrio.keys()]
    .filter((k) => !order.some((p) => p.key === k))
    .forEach((k, i) => series.push({ key: k, color: PALETTE[(i + 6) % 12], values: monthByPrio.get(k)! }));

  return (
    <div>
      <div className="kpis">
        <div className="card kpi">
          <div className="label">Current DF · {unit}</div>
          <div className="v">{compact(total)}</div>
          <div className="s">
            {fmt(rows.length)} rows{f.year ? '' : ' · all years'}
          </div>
        </div>
        <div className="card kpi">
          <div className="label">vs Last Round</div>
          <div className={`v ${diff >= 0 ? 'up' : 'down'}`}>
            {diff >= 0 ? '+' : ''}
            {compact(diff)}
          </div>
          <div className="s">{pct == null ? 'No Last Round data' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% · Last Round ${compact(lrTotal)}`}</div>
        </div>
        <div className="card kpi">
          <div className="label">Forecast share (4 + 5)</div>
          <div className="v">{total ? ((fcst / total) * 100).toFixed(0) : 0}%</div>
          <div className="s">
            {compact(fcst)} {unit.toLowerCase()} still forecast
          </div>
        </div>
        <div className="card kpi">
          <div className="label">Needs attention</div>
          <div className={`v ${attention ? 'down' : ''}`}>{fmt(attention)}</div>
          <div className="s">{fmt(added)} added rows · pending / new items / SAP check</div>
        </div>
      </div>
      {excludedRows ? (
        <div className="notice warn">
          ⚠ {fmt(excludedRows)} rows ({fmt(excludedTons, 1)} tons) have no NW or pack size, so they can't be shown in {unit.toLowerCase()}. Switch
          to Tons to include them.
        </div>
      ) : null}
      <div className="card" style={{ marginBottom: 12 }}>
        <h3>
          Monthly volume by priority <span className="muted">{unit}{yy ? ` · 20${yy}` : ''} · dashed line = Last Round</span>
        </h3>
        <Monthly series={series} line={lrMonths} months={MONTHS.map((m) => m + (yy ? `-${yy}` : ''))} unit={unit} />
      </div>
      <div className="grid2">
        {CHARTS.map(([k, t, color]) => {
          const agg = new Map<string, number>();
          const src = f.cross[k] ? V.rows({ exceptCross: k }) : rows;
          for (const r of src) {
            const tv = totals.has(r) ? totals.get(r)! : (() => { const mv = monthVals(r, uom); return mv ? mv.reduce((a, b) => a + (b || 0), 0) : 0; })();
            const key = (r[k] as string) || 'N/A';
            agg.set(key, (agg.get(key) || 0) + tv);
          }
          const items = [...agg.entries()]
            .filter(([, v]) => v > 0)
            .map(([label, value]) => ({ label, value }))
            .sort((a, b) => b.value - a.value);
          return (
            <div className="card" key={k}>
              <h3>
                {t} <span className="muted">{unit}{f.cross[k] ? ` · filtered: ${f.cross[k]}` : ''}</span>
              </h3>
              <HBar items={items} onClick={(label) => V.toggleCross(k, label)} active={f.cross[k]} color={color} unit={unit} max={k === 'buyer' ? 10 : 12} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
