"use client";

import { dateTimeShort, timeShort } from "./fmt";

export type Series = {
  label: string;
  color: string;
  values: number[];
  dashed?: boolean;
  format: (n: number) => string;
};

const W = 640;
const H = 200;
const PAD = { top: 10, right: 8, bottom: 22, left: 8 };

/** Minimal multi-series line chart in inline SVG (no chart dependency). `ts` are ms timestamps, one per value. */
export function LineChart({ title, ts, series, yFormat }: { title: string; ts: number[]; series: Series[]; yFormat: (n: number) => string }) {
  const all = series.flatMap((s) => s.values).filter(Number.isFinite);
  let min = Math.min(0, ...all);
  let max = Math.max(0, ...all);
  if (max - min < 1e-9) {
    max += 1;
    min -= 1;
  }
  const span = max - min;
  min -= span * 0.08;
  max += span * 0.08;
  const t0 = ts[0] ?? 0;
  const t1 = ts[ts.length - 1] ?? 1;
  const x = (t: number) => PAD.left + (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * (H - PAD.top - PAD.bottom);
  const path = (vals: number[]) =>
    vals
      .map((v, i) => (Number.isFinite(v) ? `${i === 0 || !Number.isFinite(vals[i - 1]) ? "M" : "L"}${x(ts[i]).toFixed(1)},${y(v).toFixed(1)}` : ""))
      .join("");
  const sameDay = new Date(t0).toDateString() === new Date(t1).toDateString();
  const tLabel = sameDay ? timeShort : dateTimeShort;
  const last = (s: Series) => s.values[s.values.length - 1];
  const desc = `${title}. ${ts.length} points from ${tLabel(t0)} to ${tLabel(t1)}. Latest: ${series.map((s) => `${s.label} ${s.format(last(s))}`).join(", ")}.`;

  return (
    <figure className="grid gap-2">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-semibold">{title}</span>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {series.map((s) => (
            <li key={s.label} className="inline-flex items-center gap-1.5">
              <svg width="14" height="4" aria-hidden>
                <line x1="0" y1="2" x2="14" y2="2" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "3 2" : undefined} />
              </svg>
              {s.label} <span className="num text-foreground">{s.format(last(s))}</span>
            </li>
          ))}
        </ul>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={desc}>
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--border)" strokeWidth="1" />
        <text x={PAD.left + 2} y={PAD.top + 9} className="fill-muted-foreground text-[10px]">
          {yFormat(max)}
        </text>
        <text x={PAD.left + 2} y={H - PAD.bottom - 3} className="fill-muted-foreground text-[10px]">
          {yFormat(min)}
        </text>
        {series.map((s) => (
          <path
            key={s.label}
            d={path(s.values)}
            fill="none"
            stroke={s.color}
            strokeWidth="1.75"
            strokeDasharray={s.dashed ? "5 4" : undefined}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        ))}
        <text x={PAD.left} y={H - 6} className="fill-muted-foreground text-[10px]">
          {tLabel(t0)}
        </text>
        <text x={W - PAD.right} y={H - 6} textAnchor="end" className="fill-muted-foreground text-[10px]">
          {tLabel(t1)}
        </text>
      </svg>
    </figure>
  );
}
