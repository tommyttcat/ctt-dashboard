'use client';

/* components/chart/RipsterBreadth.tsx — Ripster Breadth (lib/breadth/ripster; owner, 16 Dec 2026): share of liquid US stocks
 * above / inside / below their 10-minute 5/12 and 34/50 EMA clouds. Reads /api/admin/chart/ripster once a minute in market
 * hours while mounted. Sample mode makes no network calls (local dev reads production KV): a stand-in. */

import React, { useEffect, useState } from 'react';
import { poll, pollMs } from '@/lib/poll';
import type { Ripster } from '@/lib/breadth/ripster';

/* Styled like the Market card (components/chart/Watchlists MarketCard; owner, 16 Dec 2026: "make it look better more like TD"):
   no borders, raised card, panel tiles with tiny uppercase labels, thin 2px bars, light tabular numbers. */
const UP = 'var(--up)', DN = 'var(--down)', FAINT = 'var(--faint)';
const mix = (c: string, p: number) => `color-mix(in srgb, ${c} ${p}%, transparent)`;

function sample(): Ripster {
  const series: [number, number, number][] = [];
  for (let m = 580; m <= 780; m += 10) { const a = 40 - (m - 580) / 10; series.push([m, a, 100 - a - 6]); }
  return { date: 'sample', m: 780, at: Date.now(), n: 5247, universe: 5300, fast: [1545, 831, 2871], trend: [1167, 240, 3626], both: [908, 2581], score: -37, series };
}

const pc = (x: number, n: number) => (n ? (x / n) * 100 : 0);
const hm = (m: number) => `${Math.floor(m / 60) > 12 ? Math.floor(m / 60) - 12 : Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const tone = (v: number, hi: number, lo: number) => (v >= hi ? UP : v <= lo ? DN : 'var(--warn)');

function Tile({ label, value, sub, color }: { label: string; value: string; sub?: string; color: string }) {
  return (
    <div className="rounded-md bg-[var(--panel)] px-2 py-1.5 text-center min-w-0">
      <div className="text-[10px] uppercase tracking-[0.08em] text-[var(--muted)] truncate">{label}</div>
      <div className="text-[18px] font-semibold tabular-nums whitespace-nowrap leading-tight" style={{ color }}>{value}</div>
      {sub && <div className="text-[11px] leading-[1.3] tabular-nums text-[var(--muted)] truncate">{sub}</div>}
    </div>
  );
}

/** One cloud: its name, then above / inside / below as three big numbers with their word under each, then a 4px bar. */
function CloudRow({ label, v, n }: { label: string; v: [number, number, number]; n: number }) {
  const a = pc(v[0], n), i = pc(v[1], n), b = pc(v[2], n);
  const cell = (p: number, cnt: number, word: string, color: string, align: string) => (
    <div className={align}>
      <div className="text-[17px] font-semibold tabular-nums leading-tight" style={{ color }}>{p.toFixed(1)}%</div>
      <div className="text-[11px] tabular-nums text-[var(--muted)]">{word} · {cnt.toLocaleString()}</div>
    </div>
  );
  return (
    <div>
      <div className="text-[11px] uppercase tracking-[0.1em] text-[var(--muted)] mb-1">{label}</div>
      <div className="grid grid-cols-3 items-end">
        {cell(a, v[0], 'above', UP, 'text-left')}
        {cell(i, v[1], 'inside', 'var(--fg)', 'text-center')}
        {cell(b, v[2], 'below', DN, 'text-right')}
      </div>
      <div className="mt-1.5 h-[4px] rounded-full overflow-hidden flex gap-[2px]">
        <span className="rounded-full" style={{ width: `${a}%`, background: UP }} />
        <span className="rounded-full" style={{ width: `${i}%`, background: 'var(--line2)' }} />
        <span className="rounded-full" style={{ width: `${b}%`, background: DN }} />
      </div>
    </div>
  );
}

/** Today's % above / below the 34/50 cloud, one point per 10-minute bar. */
function Spark({ series }: { series: [number, number, number][] }) {
  const W = 600, H = 56, x = (m: number) => ((m - 570) / 390) * W, y = (p: number) => H - (p / 100) * H;
  const line = (k: 1 | 2) => series.map((s, j) => `${j ? 'L' : 'M'}${x(s[0]).toFixed(1)},${y(s[k]).toFixed(1)}`).join(' ');
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className="text-[11px] uppercase tracking-[0.1em] text-[var(--muted)] whitespace-nowrap">Today · % above / below 34/50</span>
        {series.length > 0 && <span className="ml-auto text-[12px] font-semibold tabular-nums"><span style={{ color: UP }}>{Math.round(series[series.length - 1][1])}%</span> <span className="text-[var(--muted)]">/</span> <span style={{ color: DN }}>{Math.round(series[series.length - 1][2])}%</span></span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-1.5 h-[56px] w-full">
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
      <div className="flex justify-between text-[10px] text-[var(--muted)] tabular-nums"><span>9:30</span><span>12</span><span>4 PM</span></div>
    </div>
  );
}

export default function RipsterBreadth({ fixture }: { fixture: boolean; phone?: boolean }) {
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

  const n = r?.n ?? 0, score = r?.score ?? 0;
  const head = (
    <div className="flex items-center gap-2.5 mb-2.5">
      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: !r ? FAINT : tone(score, 15, -15) }} />
      <span className="font-semibold text-[13.5px]">Ripster Breadth</span>
      <span className="text-[11px] text-[var(--muted)] truncate">10m EMA clouds{r ? ` · ${n.toLocaleString()} stocks · ${hm(r.m)}${r.date === 'sample' ? ' (sample)' : ''}` : ''}</span>
    </div>
  );
  const card = 'rounded-xl bg-[var(--raise)] overflow-hidden px-3.5 py-3';
  if (!r) return <section className={card}>{head}<p className="text-[12px] text-[var(--muted)]">{err ? 'Could not load.' : 'No reading yet — the first one lands at the next 10-minute close in market hours.'}</p></section>;
  const lean = score >= 15 ? 'Above the clouds' : score <= -15 ? 'Below the clouds' : 'Mixed';
  const warm = r.universe > 0 && n < r.universe * 0.9;
  const scale = (
    <div title="Average of the two clouds' (above % − below %)">
      <div className="flex items-baseline gap-2">
        <span className="text-[11px] uppercase tracking-[0.1em] text-[var(--muted)] w-[64px]">Score</span>
        <span className="text-[20px] font-semibold tabular-nums leading-none" style={{ color: tone(score, 15, -15) }}>{score > 0 ? '+' : ''}{score}</span>
        <span className="text-[13px] font-medium" style={{ color: tone(score, 15, -15) }}>{lean}</span>
        <span className="ml-auto text-[11px] text-[var(--muted)]">of ±100</span>
      </div>
      <div className="relative mt-2.5 h-[5px] rounded-full bg-[var(--line2)]">
        <span className="absolute inset-y-0 left-0 rounded-l-full" style={{ width: '42.5%', background: mix(DN, 60) }} />
        <span className="absolute inset-y-0 right-0 rounded-r-full" style={{ left: '57.5%', background: mix(UP, 60) }} />
        <span className="absolute -top-[4px] w-[13px] h-[13px] -ml-[6.5px] rounded-full border-2 border-[var(--raise)]" style={{ left: `${(Math.max(-100, Math.min(100, score)) + 100) / 2}%`, background: tone(score, 15, -15) }} />
      </div>
      <div className="flex justify-between mt-1.5 text-[10px] text-[var(--muted)] tabular-nums"><span>below &lt; −15</span><span>above &gt; +15</span></div>
    </div>
  );
  const tiles = (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(68px,1fr))] gap-1.5">
      <Tile label="Above both" value={`${pc(r.both[0], n).toFixed(1)}%`} color={UP} sub={r.both[0].toLocaleString()} />
      <Tile label="Below both" value={`${pc(r.both[1], n).toFixed(1)}%`} color={DN} sub={r.both[1].toLocaleString()} />
      <Tile label="Counted" value={n.toLocaleString()} color={warm ? 'var(--warn)' : 'var(--muted)'} sub={warm ? `of ${r.universe.toLocaleString()}` : 'stocks'} />
    </div>
  );
  return (
    <section className={card}>
      {head}
      {warm && <div className="mb-2 text-[11px] text-[var(--warn)]">Warming up: {n.toLocaleString()} of {r.universe.toLocaleString()} stocks counted (about 500 more every 10 minutes).</div>}
      {/* Two halves side by side when there is room, stacked when narrow (phone, or the News tab between open side columns). */}
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        <div className="basis-[260px] min-w-0 flex-1 space-y-4">{tiles}{scale}</div>
        <div className="basis-[260px] min-w-0 flex-1 space-y-3"><CloudRow label="5/12 cloud" v={r.fast} n={n} /><CloudRow label="34/50 cloud" v={r.trend} n={n} /><Spark series={r.series} /></div>
      </div>
    </section>
  );
}
