'use client';

/* components/chart/BenchmarkDots.tsx — the dashboard's QQQ / SPY moving-average dots at the top of the chart's left
 * column (owner, 2 Dec 2026). Same reading as components/BenchmarkStrip, which publishes it (lib/cardsBus
 * 'benchmarks'): green = price above that average, red = below. No requests of its own. */

import React, { useEffect, useState } from 'react';
import { subscribeData } from '@/lib/cardsBus';

type Ma = { label: string; value: number; above: boolean };
type Benchmark = { symbol: string; day?: Ma[]; mas?: Ma[]; week?: Ma[] };
const sample = (above: boolean[]): Ma[] => ['10', '21', '30', '50', '200'].map((label, i) => ({ label, value: 600 + i, above: above[i] }));
const FIXTURE: Benchmark[] = [
  { symbol: 'QQQ', day: sample([true, true, false, false, false]), week: sample([true, true, true, true, true]) },
  { symbol: 'SPY', day: sample([true, true, false, false, true]), week: sample([true, true, true, true, true]) },
];

export default function BenchmarkDots({ fixture, onPick }: { fixture: boolean; onPick: (t: string) => void }) {
  const [live, setLive] = useState<Benchmark[] | null>(null);
  useEffect(() => (fixture ? undefined : subscribeData<Benchmark[]>('benchmarks', setLive)), [fixture]);
  const list = fixture ? FIXTURE : live;
  if (!list?.length) return null;
  return <div className="mb-2.5 rounded-xl bg-[var(--raise)] px-3 py-2 space-y-1">{list.map(b => <Row key={b.symbol} b={b} onPick={onPick} />)}</div>;
}

function Row({ b, onPick }: { b: Benchmark; onPick: (t: string) => void }) {
  const [tf, setTf] = useState<'day' | 'week'>('day');
  const mas = tf === 'day' ? b.day ?? b.mas ?? [] : b.week ?? [];
  return (
    <div className="flex items-center gap-2 text-[11px] tabular-nums">
      <button onClick={() => onPick(b.symbol)} title={`Chart ${b.symbol}`} className="w-8 text-left font-semibold text-[var(--accent)] hover:underline">{b.symbol}</button>
      <span className="flex shrink-0 rounded-md bg-[var(--panel)] p-0.5">
        {(['day', 'week'] as const).map(k => (
          <button key={k} onClick={() => setTf(k)} aria-pressed={tf === k}
            className={`rounded px-1.5 py-px ${tf === k ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--faint)] hover:text-[var(--muted)]'}`}>{k === 'day' ? 'Day' : 'Week'}</button>
        ))}
      </span>
      <span className="flex min-w-0 flex-1 items-center justify-between">
        {mas.map(m => (
          <span key={m.label} className="flex items-center gap-1 text-[var(--muted)]" title={`${b.symbol} is ${m.above ? 'above' : 'below'} its ${m.label}-${tf} average (${m.value.toFixed(2)})`}>
            {m.label}<span className="h-1.5 w-1.5 rounded-full" style={{ background: m.above ? 'var(--up)' : 'var(--down)' }} />
          </span>
        ))}
        {!mas.length && <span className="text-[var(--faint)]">no data</span>}
      </span>
    </div>
  );
}
