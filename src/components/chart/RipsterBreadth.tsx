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
    <div className="rounded-md bg-[var(--panel)] px-1.5 py-1 text-center min-w-0">
      <div className="text-[8.5px] uppercase tracking-[0.08em] text-[var(--faint)] truncate">{label}</div>
      <div className="text-[12.5px] font-semibold tabular-nums whitespace-nowrap" style={{ color }}>{value}</div>
      {sub && <div className="text-[9.5px] leading-[1.25] tabular-nums text-[var(--muted)] truncate">{sub}</div>}
    </div>
  );
}

/** One cloud as a Market-card row: label · above / inside / below · above %, then a thin three-part bar. */
function CloudRow({ label, v, n }: { label: string; v: [number, number, number]; n: number }) {
  const a = pc(v[0], n), i = pc(v[1], n), b = pc(v[2], n);
  return (
    <div title={`${label}: ${v[0].toLocaleString()} above · ${v[1].toLocaleString()} inside · ${v[2].toLocaleString()} below`}>
      <div className="flex items-baseline gap-2 text-[12px] tabular-nums">
        <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)] w-[86px] whitespace-nowrap">{label}</span>
        <span className="font-light" style={{ color: UP }}>{a.toFixed(1)}%</span>
        <span className="text-[var(--faint)]">/</span>
        <span className="font-light text-[var(--muted)]">{i.toFixed(1)}%</span>
        <span className="text-[var(--faint)]">/</span>
        <span className="font-light" style={{ color: DN }}>{b.toFixed(1)}%</span>
        <span className="ml-auto text-[10px] text-[var(--faint)]">above / inside / below</span>
      </div>
      <div className="mt-2 h-[2px] rounded-full overflow-hidden flex bg-[var(--line2)]">
        <span style={{ width: `${a}%`, background: mix(UP, 70) }} />
        <span style={{ width: `${i}%` }} />
        <span style={{ width: `${b}%`, background: mix(DN, 70) }} />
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
        <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)] whitespace-nowrap">Today · vs 34/50</span>
        <span className="ml-auto text-[10px] tabular-nums"><span style={{ color: UP }}>above</span> <span className="text-[var(--faint)]">/</span> <span style={{ color: DN }}>below</span></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-1.5 h-[56px] w-full">
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="var(--line2)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
        {series.length > 1 && <>
          <path d={line(1)} fill="none" stroke={mix(UP, 80)} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          <path d={line(2)} fill="none" stroke={mix(DN, 80)} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        </>}
      </svg>
      <div className="flex justify-between text-[9px] text-[var(--faint)] tabular-nums"><span>9:30</span><span>12</span><span>4 PM</span></div>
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
      <span className="text-[10px] text-[var(--faint)] truncate">10m EMA clouds{r ? ` · ${n.toLocaleString()} stocks · ${hm(r.m)}${r.date === 'sample' ? ' (sample)' : ''}` : ''}</span>
    </div>
  );
  const card = 'rounded-xl bg-[var(--raise)] overflow-hidden px-3.5 py-3';
  if (!r) return <section className={card}>{head}<p className="text-[12px] text-[var(--muted)]">{err ? 'Could not load.' : 'No reading yet — the first one lands at the next 10-minute close in market hours.'}</p></section>;
  const lean = score >= 15 ? 'Above the clouds' : score <= -15 ? 'Below the clouds' : 'Mixed';
  const warm = r.universe > 0 && n < r.universe * 0.9;
  const scale = (
    <div title="Average of the two clouds' (above % − below %)">
      <div className="flex items-baseline gap-2">
        <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)] w-[86px]">Score</span>
        <span className="text-[13px] font-light tabular-nums" style={{ color: tone(score, 15, -15) }}>{score > 0 ? '+' : ''}{score}</span>
        <span className="text-[12px] font-light" style={{ color: tone(score, 15, -15) }}>{lean}</span>
        <span className="ml-auto text-[10px] text-[var(--faint)]">of ±100</span>
      </div>
      <div className="relative mt-2 h-[3px] rounded-full bg-[var(--line2)]">
        <span className="absolute inset-y-0 left-0 rounded-l-full" style={{ width: '42.5%', background: mix(DN, 35) }} />
        <span className="absolute inset-y-0 right-0 rounded-r-full" style={{ left: '57.5%', background: mix(UP, 35) }} />
        <span className="absolute -top-[3px] w-[9px] h-[9px] -ml-[4.5px] rounded-full border-2 border-[var(--raise)]" style={{ left: `${(Math.max(-100, Math.min(100, score)) + 100) / 2}%`, background: tone(score, 15, -15) }} />
      </div>
      <div className="flex justify-between mt-1 text-[9px] text-[var(--faint)] tabular-nums"><span>below &lt; −15</span><span>above &gt; +15</span></div>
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
      {warm && <div className="mb-2 text-[10px] text-[var(--warn)]">Warming up: {n.toLocaleString()} of {r.universe.toLocaleString()} stocks counted (about 500 more every 10 minutes).</div>}
      {/* Two halves side by side when there is room, stacked when narrow (phone, or the News tab between open side columns). */}
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        <div className="basis-[260px] min-w-0 flex-1 space-y-4">{tiles}{scale}</div>
        <div className="basis-[260px] min-w-0 flex-1 space-y-3"><CloudRow label="5/12 cloud" v={r.fast} n={n} /><CloudRow label="34/50 cloud" v={r.trend} n={n} /><Spark series={r.series} /></div>
      </div>
    </section>
  );
}
