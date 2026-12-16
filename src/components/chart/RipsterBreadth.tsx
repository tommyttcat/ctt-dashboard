'use client';

/* components/chart/RipsterBreadth.tsx — Ripster Breadth (lib/breadth/ripster; owner, 16 Dec 2026): share of liquid US stocks
 * above / inside / below their 10-minute 5/12 and 34/50 EMA clouds. Reads /api/admin/chart/ripster once a minute in market
 * hours while mounted. Sample mode makes no network calls (local dev reads production KV): a stand-in. */

import React, { useEffect, useState } from 'react';
import { poll, pollMs } from '@/lib/poll';
import type { Ripster } from '@/lib/breadth/ripster';

const UP = '#22c55e', DN = '#ef4444', MID = 'rgba(148,163,184,0.35)';

function sample(): Ripster {
  const series: [number, number, number][] = [];
  for (let m = 580; m <= 780; m += 10) { const a = 40 - (m - 580) / 10; series.push([m, a, 100 - a - 6]); }
  return { date: 'sample', m: 780, at: Date.now(), n: 5247, universe: 5300, fast: [1545, 831, 2871], trend: [1167, 240, 3626], both: [908, 2581], score: -37, series };
}

const pc = (x: number, n: number) => (n ? (x / n) * 100 : 0);
const hm = (m: number) => `${Math.floor(m / 60) > 12 ? Math.floor(m / 60) - 12 : Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;

function Bar({ a, i, b, n }: { a: number; i: number; b: number; n: number }) {
  return (
    <div className="flex h-1.5 w-full gap-[2px] overflow-hidden rounded-full">
      <div style={{ width: `${pc(a, n)}%`, background: UP }} />
      <div style={{ width: `${pc(i, n)}%`, background: MID }} />
      <div style={{ width: `${pc(b, n)}%`, background: DN }} />
    </div>
  );
}

function Cloud({ title, sub, v, n }: { title: string; sub: string; v: [number, number, number]; n: number }) {
  return (
    <div className="rounded-lg border border-[var(--line)] p-3">
      <div className="text-[11px]"><b className="text-[var(--fg)]">{title}</b> <span className="text-[var(--muted)]">{sub}</span></div>
      <div className="mt-1.5 flex items-end justify-between font-mono">
        <div><div className="text-lg" style={{ color: UP }}>{pc(v[0], n).toFixed(1)}%</div><div className="text-[10px] text-[var(--muted)]">above · {v[0].toLocaleString()}</div></div>
        <div className="text-[10px] text-[var(--muted)]">{v[1].toLocaleString()} inside</div>
        <div className="text-right"><div className="text-lg" style={{ color: DN }}>{pc(v[2], n).toFixed(1)}%</div><div className="text-[10px] text-[var(--muted)]">{v[2].toLocaleString()} · below</div></div>
      </div>
      <div className="mt-2"><Bar a={v[0]} i={v[1]} b={v[2]} n={n} /></div>
    </div>
  );
}

function Spark({ series }: { series: [number, number, number][] }) {
  const W = 600, H = 70, x = (m: number) => ((m - 570) / 390) * W, y = (p: number) => H - (p / 100) * H;
  const line = (k: 1 | 2) => series.map((s, j) => `${j ? 'L' : 'M'}${x(s[0]).toFixed(1)},${y(s[k]).toFixed(1)}`).join(' ');
  const last = series[series.length - 1];
  return (
    <div className="rounded-lg border border-[var(--line)] p-3">
      <div className="flex items-start gap-3">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[70px] min-w-0 flex-1">
          <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke={MID} strokeDasharray="4 6" />
          {series.length > 1 && <><path d={line(1)} fill="none" stroke={UP} strokeWidth={2} vectorEffect="non-scaling-stroke" /><path d={line(2)} fill="none" stroke={DN} strokeWidth={2} vectorEffect="non-scaling-stroke" /></>}
        </svg>
        {last && <div className="shrink-0 space-y-1 text-[10px] font-mono">
          <div className="rounded border px-2 py-0.5" style={{ color: UP, borderColor: UP }}>ABOVE {Math.round(last[1])}%</div>
          <div className="rounded border px-2 py-0.5" style={{ color: DN, borderColor: DN }}>BELOW {Math.round(last[2])}%</div>
          <div className="text-[var(--muted)]">% vs 10m 34/50 today</div>
        </div>}
      </div>
      <div className="mt-1 flex justify-between text-[10px] font-mono text-[var(--muted)]"><span>9:30</span><span>12</span><span>4 PM</span></div>
    </div>
  );
}

export default function RipsterBreadth({ fixture, phone = false }: { fixture: boolean; phone?: boolean }) {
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

  const head = (
    <div className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[11px]">
      <b className="text-[13px] text-[var(--fg)]">Ripster Breadth</b>
      <span className="text-[var(--muted)]">share of liquid stocks above vs below their 10-minute Ripster EMA clouds{r ? ` · ${r.n.toLocaleString()} stocks · as of ${hm(r.m)}${r.date !== 'sample' ? '' : ' (sample)'}` : ''}</span>
    </div>
  );
  if (!r) return <div className="p-3 text-[11px] text-[var(--muted)]">{head}{err ? 'Could not load.' : 'No reading yet — the first one lands at the next 10-minute close in market hours.'}</div>;
  const n = r.n, lean = r.score >= 15 ? 'Leaning above the clouds' : r.score <= -15 ? 'Leaning below the clouds' : 'Mixed around the clouds';
  const warm = r.universe && n < r.universe * 0.9;
  return (
    <div className="p-3">
      {head}
      {warm && <div className="mb-2 text-[10px] text-amber-400">Warming up: {n.toLocaleString()} of {r.universe.toLocaleString()} stocks counted so far (new names are seeded ~500 every 10 minutes).</div>}
      <div className={`grid gap-3 ${phone ? 'grid-cols-1' : 'grid-cols-[minmax(240px,1fr)_2fr_2fr]'}`}>
        <div className={`rounded-lg border border-[var(--line)] p-3 ${phone ? '' : 'row-span-2'}`}>
          <div className="text-[11px]"><b className="text-[var(--fg)]">Overall picture</b> <span className="text-[var(--muted)]">both 10m clouds</span></div>
          <div className="mt-1 font-mono"><span className="text-3xl" style={{ color: r.score >= 0 ? UP : DN }}>{r.score > 0 ? '+' : ''}{r.score}</span> <span className="text-[11px] text-[var(--muted)]">of ±100</span></div>
          <div className="relative mt-2 h-1.5 rounded-full" style={{ background: `linear-gradient(90deg, ${DN}, ${MID} 50%, ${UP})` }}>
            <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bg)] bg-white" style={{ left: `${(r.score + 100) / 2}%` }} />
          </div>
          <div className="mt-2 text-[11px]" style={{ color: r.score >= 15 ? UP : r.score <= -15 ? DN : 'var(--muted)' }}>{lean}</div>
          <div className="mt-2 grid grid-cols-2 gap-2 font-mono">
            <div className="rounded border p-2" style={{ borderColor: UP }}><div className="text-[10px]" style={{ color: UP }}>ABOVE BOTH</div><div className="text-sm text-[var(--fg)]">{pc(r.both[0], n).toFixed(1)}% <span className="text-[10px] text-[var(--muted)]">{r.both[0].toLocaleString()}</span></div></div>
            <div className="rounded border p-2" style={{ borderColor: DN }}><div className="text-[10px]" style={{ color: DN }}>BELOW BOTH</div><div className="text-sm text-[var(--fg)]">{pc(r.both[1], n).toFixed(1)}% <span className="text-[10px] text-[var(--muted)]">{r.both[1].toLocaleString()}</span></div></div>
          </div>
        </div>
        <Cloud title="10m 5/12 cloud" sub="fast cloud · above / inside / below" v={r.fast} n={n} />
        <Cloud title="10m 34/50 cloud" sub="trend cloud · above / inside / below" v={r.trend} n={n} />
        <div className={phone ? '' : 'col-span-2'}><Spark series={r.series} /></div>
      </div>
    </div>
  );
}
