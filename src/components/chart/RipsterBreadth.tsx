'use client';

/* components/chart/RipsterBreadth.tsx — Ripster Breadth (lib/breadth/ripster; owner, 16 Dec 2026): share of liquid US stocks
 * above / inside / below their 10-minute 5/12 and 34/50 EMA clouds. Reads /api/admin/chart/ripster once a minute in market
 * hours while mounted. Sample mode makes no network calls (local dev reads production KV): a stand-in. Since 19 Dec 2026 it shows
 * only today's % above / below the 34/50 cloud. */

import React, { useEffect, useState } from 'react';
import { poll, pollMs } from '@/lib/poll';
import type { Ripster } from '@/lib/breadth/ripster';

/* Styled like the Market card (components/chart/Watchlists MarketCard; owner, 16 Dec 2026: "make it look better more like TD"):
   no borders, raised card, panel tiles with tiny uppercase labels, thin 2px bars, light tabular numbers. */
const UP = 'var(--up)', DN = 'var(--down)';

function sample(): Ripster {
  const series: [number, number, number][] = [];
  for (let m = 580; m <= 780; m += 10) { const a = 40 - (m - 580) / 10; series.push([m, a, 100 - a - 6]); }
  return { date: 'sample', m: 780, at: Date.now(), n: 5247, universe: 5300, fast: [1545, 831, 2871], trend: [1167, 240, 3626], both: [908, 2581], score: -37, series };
}

/** Today's % above / below the 34/50 cloud, one point per 10-minute bar. */
function Spark({ series, small = false }: { series: [number, number, number][]; small?: boolean }) {
  const W = 600, H = small ? 34 : 56, x = (m: number) => ((m - 570) / 390) * W, y = (p: number) => H - (p / 100) * H;
  const line = (k: 1 | 2) => series.map((s, j) => `${j ? 'L' : 'M'}${x(s[0]).toFixed(1)},${y(s[k]).toFixed(1)}`).join(' ');
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className={`${small ? 'text-[9px] text-[var(--faint)]' : 'text-[11px] text-[var(--muted)]'} uppercase tracking-[0.1em] whitespace-nowrap`}>Today · % above / below 34/50</span>
        {series.length > 0 && <span className={`ml-auto ${small ? 'text-[11px] font-light' : 'text-[12px] font-semibold'} tabular-nums`}><span style={{ color: UP }}>{Math.round(series[series.length - 1][1])}%</span> <span className="text-[var(--muted)]">/</span> <span style={{ color: DN }}>{Math.round(series[series.length - 1][2])}%</span></span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={small ? 'mt-1 h-[34px] w-full' : 'mt-1.5 h-[56px] w-full'}>
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="var(--line2)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
        {series.length > 1 && <>
          <path d={line(1)} fill="none" stroke={UP} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          <path d={line(2)} fill="none" stroke={DN} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </>}
        {series.length === 1 && <>
          <line x1={x(series[0][0]) - 4} x2={x(series[0][0]) + 4} y1={y(series[0][1])} y2={y(series[0][1])} stroke={UP} strokeWidth={4} vectorEffect="non-scaling-stroke" />
          <line x1={x(series[0][0]) - 4} x2={x(series[0][0]) + 4} y1={y(series[0][2])} y2={y(series[0][2])} stroke={DN} strokeWidth={4} vectorEffect="non-scaling-stroke" />
        </>}
      </svg>
      <div className={`flex justify-between ${small ? 'text-[8.5px] text-[var(--faint)]' : 'text-[10px] text-[var(--muted)]'} tabular-nums`}><span>9:30</span><span>12</span><span>4 PM</span></div>
    </div>
  );
}

/** `bare`: no card of its own, for inside the desktop Market card above Chop (owner, 19 Dec 2026). */
export default function RipsterBreadth({ fixture, bare = false }: { fixture: boolean; phone?: boolean; bare?: boolean }) {
  const [r, setR] = useState<Ripster | null>(fixture ? sample() : null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (fixture) return;
    let stale = false;
    const load = () => fetch('/api/admin/chart/ripster').then(x => (x.ok ? x.json() : Promise.reject(x.status))).then(j => { if (!stale) { setR(j.ripster ?? null); setErr(false); } }).catch(() => { if (!stale) setErr(true); });
    load();
    const stop = poll(load, pollMs.marketHours(60_000, 900_000));
    return () => { stale = true; stop(); };
  }, [fixture]);

  /* Only today's chart (owner, 19 Dec 2026: "For Ripster I only want to see this. Ditch the rest"): the title, tiles, score and
     cloud rows are gone. */
  const card = 'rounded-xl bg-[var(--raise)] overflow-hidden px-3.5 py-3';
  const body = !r ? <p className="text-[12px] text-[var(--muted)]">Ripster breadth: {err ? 'could not load.' : 'no reading yet — the first one lands at the next 10-minute close in market hours.'}</p> : <Spark series={r.series} small={bare} />;
  return bare ? body : <section className={card}>{body}</section>;
}
