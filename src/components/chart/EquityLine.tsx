'use client';

/* components/chart/EquityLine.tsx — a small line of the paper account's value, with ranges (owner, 2 Dec 2026). The
 * dotted line is where the range started (1D: the last close). Green above it, red below. 1D runs 4 AM to 8 PM New York,
 * so the line stops at "now". Point at it for the value at that time. */

import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { poll } from '@/lib/poll';
import { bq, getBroker, serverBroker, subscribeBroker } from '@/lib/chart/brokerSel';

const RANGES = ['1D', '1W', '1M', '3M', 'YTD', '1Y', 'ALL'] as const;
type Range = (typeof RANGES)[number];
const KEY = 'ctt_equity_range';
const W = 300, H = 46, PAD = 3;

const etParts = (t: number) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).map(p => [p.type, p.value]));
const stamp = (t: number, r: Range) => new Intl.DateTimeFormat('en-US', r === '1D' ? { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' } : r === '1W' ? { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' } : { timeZone: 'America/New_York', month: 'short', day: 'numeric', ...(r === '1Y' || r === 'ALL' ? { year: 'numeric' } : {}) }).format(t);
const cash = (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function EquityLine({ equity, lastClose }: { equity: number | null; lastClose: number | null }) {
  const [range, setRange] = useState<Range>(() => { try { const v = localStorage.getItem(KEY) as Range; return RANGES.includes(v) ? v : '1D'; } catch { return '1D'; } });
  const [got, setGot] = useState<{ range: Range; points: [number, number][]; base: number | null; error?: string } | null>(null);
  const [at, setAt] = useState<number | null>(null);   // the point under the pointer
  const broker = useSyncExternalStore(subscribeBroker, getBroker, serverBroker);   // the tab's broker (lib/chart/brokerSel)

  useEffect(() => {
    let on = true;
    const load = () => fetch(bq(`/api/admin/broker/history?range=${range}`, broker), { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (on) setGot({ range, points: Array.isArray(j.points) ? j.points : [], base: j.base ?? null, error: j.error }); })
      .catch(() => { if (on) setGot(g => (g?.range === range ? g : { range, points: [], base: null, error: 'Could not load' })); });
    load();
    const stop = poll(load, range === '1D' ? 60_000 : 600_000);
    return () => { on = false; stop(); };
  }, [range, broker]);

  const view = useMemo(() => {
    if (!got || got.range !== range || !got.points.length) return null;
    const pts = [...got.points];
    const base = range === '1D' && lastClose ? lastClose : got.base ?? pts[0][1];
    const last = pts[pts.length - 1];
    if (equity != null && equity > 0) pts[pts.length - 1] = [last[0], equity];   // end on the value shown above
    let t0 = pts[0][0], t1 = last[0];
    if (range === '1D') {   // the whole 4 AM – 8 PM day of the last point
      const p = etParts(last[0]), min = Number(p.hour) * 60 + Number(p.minute);
      t0 = last[0] - (min - 240) * 60_000; t1 = t0 + 16 * 3_600_000;
    }
    const vals = pts.map(p => p[1]), lo = Math.min(base, ...vals), hi = Math.max(base, ...vals), span = hi - lo || 1;
    const x = (t: number) => (t1 > t0 ? Math.max(0, Math.min(W, ((t - t0) / (t1 - t0)) * W)) : W);
    const y = (v: number) => PAD + (1 - (v - lo) / span) * (H - 2 * PAD);
    return { pts, base, x, y, xs: pts.map(p => x(p[0])), path: pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(' ') };
  }, [got, range, equity, lastClose]);

  const pick = (r: Range) => { setRange(r); setAt(null); try { localStorage.setItem(KEY, r); } catch { /* storage off */ } };
  const shown = view ? view.pts[at != null && at < view.pts.length ? at : view.pts.length - 1] : null;
  const diff = view && shown ? shown[1] - view.base : null;
  const end = view ? view.pts[view.pts.length - 1][1] - view.base : 0;
  const color = end >= 0 ? 'var(--up)' : 'var(--down)';

  return (
    <div className="rounded-lg bg-[var(--raise)] px-2 py-1.5 text-[10px] tabular-nums">
      <div className="flex h-[14px] items-baseline gap-2">
        {diff != null && view ? <>
          <span className="font-semibold" style={{ color: diff === 0 ? 'var(--muted)' : diff > 0 ? 'var(--up)' : 'var(--down)' }}>{cash(diff)} ({diff >= 0 ? '+' : '−'}{Math.abs((diff / view.base) * 100).toFixed(2)}%)</span>
          <span className="ml-auto text-[var(--faint)]">{at != null && shown ? stamp(shown[0], range) : range}</span>
        </> : <span className="text-[var(--faint)]">{!got || got.range !== range ? 'Loading…' : got.error || 'No history yet'}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[32px] w-full" aria-label={`Account value, ${range}`}
        onPointerLeave={() => setAt(null)}
        onPointerMove={e => {
          if (!view) return;
          const b = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * W;
          let best = 0;
          view.xs.forEach((v, i) => { if (Math.abs(v - px) < Math.abs(view.xs[best] - px)) best = i; });
          setAt(best);
        }}>
        {view && <>
          <line x1={0} x2={W} y1={view.y(view.base)} y2={view.y(view.base)} stroke="var(--faint)" strokeWidth={1} strokeDasharray="1 4" vectorEffect="non-scaling-stroke" />
          {at != null && <line x1={view.xs[at]} x2={view.xs[at]} y1={0} y2={H} stroke="var(--faint)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
          <path d={view.path} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </>}
      </svg>
      <div className="mt-0.5 flex justify-between">
        {RANGES.map(r => (
          <button key={r} onClick={() => pick(r)} aria-pressed={range === r}
            className={`rounded px-1 leading-[15px] ${range === r ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>{r}</button>
        ))}
      </div>
    </div>
  );
}
