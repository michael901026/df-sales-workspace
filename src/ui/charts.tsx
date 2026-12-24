/** Lightweight SVG charts (no external library). Click a bar to cross-filter. Ported from ui__charts.js. */
import { useEffect, useRef, useState } from 'react';
import { compact, fmt } from '../logic/util';

export const PALETTE = [
  '#1f4e9c', '#3d8bd9', '#22a39f', '#f0a43a', '#e8743b', '#8e6bd6',
  '#d1495b', '#5aa469', '#7f8c9f', '#c7a252', '#3a506b', '#9c6644',
];

export interface HBarItem {
  label: string;
  value: number;
}

export function HBar({
  items,
  onClick,
  active,
  max = 10,
  color = '#2f5fb3',
  unit = '',
}: {
  items: HBarItem[];
  onClick?: (label: string) => void;
  active?: string | null;
  max?: number;
  color?: string;
  unit?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(520);
  useEffect(() => {
    if (ref.current) setW(Math.max(320, ref.current.clientWidth || 520));
  }, [items.length]);

  if (!items.length) return <div className="chart empty">No data</div>;
  let list = items.slice(0, max);
  if (items.length > max) {
    const rest = items.slice(max);
    list = [...list, { label: `Others (${rest.length})`, value: rest.reduce((a, b) => a + b.value, 0), other: true } as HBarItem & { other: boolean }];
  }
  const rowH = 24;
  const labelW = Math.min(230, Math.round(w * 0.38));
  const valW = 92;
  const H = list.length * rowH + 6;
  const maxChars = Math.floor(labelW / 7.4);
  const top = Math.max(...list.map((d) => d.value), 1);
  const total = items.reduce((a, b) => a + b.value, 0) || 1;

  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${H}`} width={w} height={H} style={{ maxWidth: '100%' }}>
        {list.map((d, i) => {
          const isOther = !!(d as { other?: boolean }).other;
          const bw = Math.max(1, ((w - labelW - valW - 10) * d.value) / top);
          const y = i * rowH + 3;
          const isActive = active != null && active === d.label;
          const dim = active != null && !isActive;
          const label = d.label.length > maxChars ? d.label.slice(0, maxChars - 1) + '…' : d.label;
          return (
            <g
              key={d.label}
              className={isOther ? '' : 'bar'}
              tabIndex={isOther ? -1 : 0}
              role="button"
              aria-label={`${d.label}: ${fmt(d.value, 1)} ${unit}`}
              style={{ cursor: isOther ? 'default' : 'pointer' }}
              onClick={() => !isOther && onClick?.(d.label)}
              onKeyDown={(e) => {
                if (!isOther && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onClick?.(d.label);
                }
              }}
            >
              <title>
                {d.label} — {fmt(d.value, 1)} {unit} ({((d.value / total) * 100).toFixed(1)}%)
              </title>
              <text x={labelW - 6} y={y + 15} textAnchor="end" fontSize={11.5} fill={dim ? '#98a2b3' : '#344054'}>
                {label}
              </text>
              <rect
                className="fill"
                x={labelW}
                y={y + 3}
                width={bw}
                height={rowH - 8}
                rx={3}
                fill={isOther ? '#c4cbd8' : color}
                opacity={dim ? 0.3 : 1}
                stroke={isActive ? '#00126b' : undefined}
                strokeWidth={isActive ? 2 : undefined}
              />
              <text x={labelW + bw + 6} y={y + 15} fontSize={11} fill="#475467">
                {compact(d.value)} · {((d.value / total) * 100).toFixed(0)}%
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export interface MonthlySeries {
  key: string;
  color: string;
  values: number[];
}

export function Monthly({
  series,
  line,
  lineLabel = 'Last Round',
  months,
  unit = '',
}: {
  series: MonthlySeries[];
  line?: number[];
  lineLabel?: string;
  months: string[];
  unit?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(760);
  useEffect(() => {
    if (ref.current) setW(Math.max(360, ref.current.clientWidth || 760));
  }, [series.length]);
  const H = 270;
  const L = 56;
  const B = 26;
  const T = 14;
  const R = 10;
  const totals = months.map((_, m) => series.reduce((a, s) => a + (s.values[m] || 0), 0));
  const top = Math.max(...totals, ...(line || [0]), 1) * 1.08;
  const bw = (w - L - R) / 12;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);

  const gridLines = [0, 1, 2, 3, 4].map((k) => (top / 4) * k);

  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${H}`} width={w} height={H} style={{ maxWidth: '100%' }}>
        {gridLines.map((v, i) => (
          <g key={i}>
            <line x1={L} x2={w - R} y1={y(v)} y2={y(v)} stroke="#eef1f6" />
            <text x={L - 6} y={y(v) + 4} fontSize={10.5} textAnchor="end" fill="#667085">
              {compact(v)}
            </text>
          </g>
        ))}
        {months.map((mLabel, m) => {
          let acc = 0;
          const x = L + m * bw + bw * 0.18;
          const barW = bw * 0.64;
          const bars = series.map((s) => {
            const v = s.values[m] || 0;
            if (!v) return null;
            const y1 = y(acc + v);
            const y0 = y(acc);
            const el = (
              <rect key={s.key} x={x} y={y1} width={barW} height={Math.max(0, y0 - y1)} fill={s.color}>
                <title>
                  {mLabel} · {s.key}: {fmt(v, 1)} {unit}
                </title>
              </rect>
            );
            acc += v;
            return el;
          });
          return (
            <g key={m}>
              {bars}
              <text x={L + m * bw + bw / 2} y={H - 8} fontSize={11} textAnchor="middle" fill="#475467">
                {mLabel}
              </text>
              {totals[m] ? (
                <text x={L + m * bw + bw / 2} y={y(totals[m]) - 4} fontSize={10} textAnchor="middle" fill="#344054">
                  {compact(totals[m])}
                </text>
              ) : null}
            </g>
          );
        })}
        {line && line.some((v) => v) ? (
          <>
            <polyline
              points={line.map((v, m) => `${L + m * bw + bw / 2},${y(v)}`).join(' ')}
              fill="none"
              stroke="#111827"
              strokeDasharray="5 4"
              strokeWidth={1.6}
            />
            {line.map((v, m) => (
              <circle key={m} cx={L + m * bw + bw / 2} cy={y(v)} r={2.6} fill="#111827">
                <title>
                  {lineLabel} {months[m]}: {fmt(v, 1)} {unit}
                </title>
              </circle>
            ))}
          </>
        ) : null}
      </svg>
      <div className="legend">
        {series.map((s) => (
          <span key={s.key}>
            <i style={{ background: s.color }} />
            {s.key}
          </span>
        ))}
        {line ? (
          <span>
            <i style={{ background: 'none', borderTop: '2px dashed #111827', height: 0, width: 14 }} />
            {lineLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}
