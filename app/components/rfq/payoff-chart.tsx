"use client";

import { useId, useMemo } from "react";
import { pnlAt, type RfqLeg } from "./model";

const W = 640, H = 220, PAD = { l: 44, r: 26, t: 14, b: 26 };

/** Requester P&L at expiry vs SOL price. Green above zero, red below; spot and breakevens marked. */
export function PayoffChart({ legs, size, netPremiumUsd, spot, breakevens }: { legs: RfqLeg[]; size: number; netPremiumUsd: number; spot: number; breakevens: number[] }) {
  const id = useId();
  const m = useMemo(() => {
    const ks = legs.map((l) => l.strike);
    const lo = Math.min(...ks, spot) * 0.9, hi = Math.max(...ks, spot) * 1.1;
    const n = 160;
    const xs = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
    const ys = xs.map((x) => pnlAt(legs, size, netPremiumUsd, x));
    let yMin = Math.min(...ys, 0), yMax = Math.max(...ys, 0);
    const padY = (yMax - yMin || 1) * 0.12;
    yMin -= padY; yMax += padY;
    const sx = (x: number) => PAD.l + ((x - lo) / (hi - lo)) * (W - PAD.l - PAD.r);
    const sy = (y: number) => PAD.t + ((yMax - y) / (yMax - yMin)) * (H - PAD.t - PAD.b);
    const line = xs.map((x, i) => `${i ? "L" : "M"}${sx(x).toFixed(1)},${sy(ys[i]).toFixed(1)}`).join("");
    const area = `${line}L${sx(hi).toFixed(1)},${sy(0).toFixed(1)}L${sx(lo).toFixed(1)},${sy(0).toFixed(1)}Z`;
    const ticksX = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
    const ticksY = [yMin + padY, 0, yMax - padY].filter((v, i, a) => a.findIndex((w) => Math.abs(w - v) < 1e-9) === i);
    return { sx, sy, line, area, ticksX, ticksY, zeroY: sy(0) };
  }, [legs, size, netPremiumUsd, spot]);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Profit and loss at expiry by SOL price">
      <defs>
        <clipPath id={`${id}-up`}><rect x="0" y="0" width={W} height={m.zeroY} /></clipPath>
        <clipPath id={`${id}-dn`}><rect x="0" y={m.zeroY} width={W} height={H - m.zeroY} /></clipPath>
      </defs>
      {m.ticksY.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={m.sy(v)} y2={m.sy(v)} className={v === 0 ? "stroke-foreground/40" : "stroke-border"} strokeDasharray={v === 0 ? undefined : "3 4"} />
          <text x={PAD.l - 6} y={m.sy(v) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">{v === 0 ? "$0" : `${v > 0 ? "+" : "−"}$${Math.abs(v).toFixed(2)}`}</text>
        </g>
      ))}
      {m.ticksX.map((x) => (
        <text key={x} x={m.sx(x)} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[11px] tabular-nums">${x.toFixed(x < 100 ? 1 : 0)}</text>
      ))}
      <path d={m.area} clipPath={`url(#${id}-up)`} className="fill-positive/15" />
      <path d={m.area} clipPath={`url(#${id}-dn)`} className="fill-destructive/12" />
      <path d={m.line} clipPath={`url(#${id}-up)`} className="fill-none stroke-positive" strokeWidth={2} />
      <path d={m.line} clipPath={`url(#${id}-dn)`} className="fill-none stroke-destructive" strokeWidth={2} />
      {breakevens.map((b) => (
        <circle key={b} cx={m.sx(b)} cy={m.zeroY} r={3.5} className="fill-background stroke-foreground" strokeWidth={1.5} />
      ))}
      <line x1={m.sx(spot)} x2={m.sx(spot)} y1={PAD.t} y2={H - PAD.b} className="stroke-primary" strokeDasharray="2 3" />
      <text x={m.sx(spot) + 4} y={PAD.t + 10} className="fill-primary text-[11px] font-medium">spot ${spot.toFixed(2)}</text>
    </svg>
  );
}
