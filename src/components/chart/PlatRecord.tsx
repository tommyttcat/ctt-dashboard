'use client';

/* components/chart/PlatRecord.tsx — how the Plan a Trade verdicts turned out (owner, 26 Dec 2026). Shut until pressed: opening
 * it is what scores the finished plans (api/admin/chart/plat-log), so it costs nothing otherwise. `baxtor`: the same for what Baxtor said (api/admin/chart/calls). */

import React, { useState } from 'react';
import { CALL } from '@/lib/planResult';
import { reading, tally, type Leg, type PlatRec } from '@/lib/platLog';

type T = ReturnType<typeof tally>;
interface Data { day: T; swing: T; recent: PlatRec[]; left: number }
const END: Record<string, string> = { target: 'Hit target', stop: 'Hit stop', close: 'Ran out of time', void: 'Not counted' };
const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
const tone = (v: number) => (v > 0 ? 'text-[var(--up)]' : v < 0 ? 'text-[var(--down)]' : 'text-[var(--muted)]');
const dayName = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/* Made-up numbers for sample mode (?fixture=1). */
const leg = (c: Leg['c'], x?: Leg['x'], p?: number): Leg => ({ c, long: true, e: 100, st: 97, tg: 104, on: '2026-12-22', until: '2026-12-22', pT: 38, pS: 50, x, p });
const SAMPLE: PlatRec[] = [['NVDA', leg('Worth a look', 'target', 4)], ['AMD', leg('Mixed', 'stop', -3)], ['TSLA', leg('Pass', 'close', 0.6)], ['MU', leg('Worth a look')]].map(([s, day], i) => ({ s: s as string, at: i, live: true, bar: 10, end: 78, day: day as Leg, swing: leg('Mixed') }));

const YES = 'Long or short';
function Table({ title, t, baxtor }: { title: string; t: T; baxtor: boolean }) {
  return (
    <div className="min-w-0">
      <h4 className="text-[13px] font-semibold text-[var(--text)]">{title}</h4>
      <table className="mt-1.5 w-full text-[12px] tabular-nums">
        <thead><tr className="text-left text-[var(--muted)]">{['Verdict', 'Plans', 'Target', 'Stop', 'Average'].map((h, i) => <th key={h} className={`py-1 font-normal ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody>{t.rows.filter(r => !baxtor || r.call !== 'Mixed').map(r => (
          <tr key={r.call} className="border-t border-[var(--line)] text-[var(--text)]">
            <td className={`py-1.5 font-semibold ${CALL[r.call]}`}>{baxtor && r.call !== 'Pass' ? YES : r.call}</td><td className="text-right">{r.n}</td>
            <td className="text-right" title={r.n ? `The plans said ${r.said}% on average` : undefined}>{r.n ? `${r.target}%` : '—'}</td><td className="text-right">{r.n ? `${r.stop}%` : '—'}</td>
            <td className={`text-right font-semibold ${r.n ? tone(r.avg) : ''}`}>{r.n ? pct(r.avg) : '—'}</td>
          </tr>))}</tbody>
      </table>
      <p className="mt-1.5 text-[12px] leading-[1.5] text-[var(--muted)]">{reading(t, baxtor ? YES : undefined)}{t.waiting > 0 && ` ${t.waiting} still running.`}{t.voids > 0 && ` ${t.voids} not counted (a split, or it opened past its stop or target).`}</p>
    </div>
  );
}

export default function PlatRecord({ fixture, baxtor = false }: { fixture: boolean; baxtor?: boolean }) {
  const [open, setOpen] = useState(false), [data, setData] = useState<Data | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const load = async () => {
    setBusy(true); setErr('');
    if (fixture) setData({ day: tally(SAMPLE, 'day'), swing: tally(SAMPLE, 'swing'), recent: SAMPLE, left: 0 });
    else try {
      const r = await fetch(`/api/admin/chart/${baxtor ? 'calls' : 'plat-log'}`), j = await r.json();
      if (r.ok) setData(j as Data); else setErr(j.error || 'That did not work. Try again.');
    } catch { setErr('That did not work. Try again.'); }
    setBusy(false);
  };
  const cell = (l?: Leg) => (!l ? <span className="text-[var(--muted)]">—</span> : <><span className={CALL[l.c]}>{!baxtor ? l.c : l.c === 'Pass' ? 'Pass' : l.long ? 'Long' : 'Short'}</span>{' '}{l.x ? <span className="text-[var(--muted)]">{END[l.x]}{l.x !== 'void' && <span className={`ml-1 ${tone(l.p ?? 0)}`}>{pct(l.p ?? 0)}</span>}</span> : <span className="text-[var(--muted)]">Running</span>}</>);
  return (
    <section className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
      <button onClick={() => { const o = !open; setOpen(o); if (o) void load(); }} aria-expanded={open} className="flex w-full items-baseline gap-2 text-left">
        <h3 className="text-[15px] font-semibold text-[var(--text)]">{baxtor ? 'How Baxtor’s calls have done' : 'How PLAT has done'}</h3>
        <span className="ml-auto text-[13px] text-[var(--accent)]">{open ? 'Hide' : 'Show results'}</span>
      </button>
      {open && busy && !data && <p className="mt-3 text-[13px] text-[var(--muted)]">Checking finished plans…</p>}
      {open && err && <p role="alert" className="mt-3 text-[13px] text-[var(--down)]">{err}</p>}
      {open && data && (data.recent.length === 0
        ? <p className="mt-3 text-[13px] leading-[1.5] text-[var(--muted)]">{baxtor ? 'Nothing saved yet. Ask Baxtor what he thinks of a stock and his call is scored here once it finishes.' : 'Nothing saved yet. Press PLAT on any stock and its plans are scored here once they finish.'}</p>
        : <>
          <div className="mt-3 grid gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))]"><Table title="Day trades" t={data.day} baxtor={baxtor} /><Table title="Swing trades" t={data.swing} baxtor={baxtor} /></div>
          <h4 className="mt-4 text-[13px] font-semibold text-[var(--text)]">Latest</h4>
          <ul className="mt-1 text-[12px] leading-[1.5]">{data.recent.map(r => (
            <li key={r.s + r.at} className="flex flex-wrap gap-x-4 border-t border-[var(--line)] py-1.5 text-[var(--text)]">
              <span className="w-24 shrink-0"><b>{r.s}</b> <span className="text-[var(--muted)]">{dayName((r.day ?? r.swing)!.on)}</span></span>
              <span><span className="text-[var(--muted)]">Day </span>{cell(r.day)}</span><span><span className="text-[var(--muted)]">Swing </span>{cell(r.swing)}</span>
            </li>))}</ul>
          {data.left > 0 && <button onClick={() => void load()} disabled={busy} className="mt-2 text-[12px] text-[var(--accent)] hover:underline">{busy ? 'Checking…' : `Score ${data.left} more`}</button>}
          <p className="mt-3 text-[12px] leading-[1.5] text-[var(--muted)]">{baxtor ? 'Only his first call on a stock each day counts. A pass is scored as if it had been taken, to compare.' : 'Only the first press per stock per day counts.'} Day trades finish at the close, swings after 10 trading days. If a bar touched both levels, it counts as the stop. Before costs.</p>
        </>)}
    </section>
  );
}
