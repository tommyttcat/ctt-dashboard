'use client';

/* components/chart/Recommendations.tsx — Baxtor's long and short calls on the Trading Desk (owner, 2 Jan 2027). Each with its entry, stop, target, the main reason
 * against and how it ended; his score sits above them. Read once when the Desk opens (1 KV read, owner only); "Check today's names" runs only when pressed. */
import React, { useCallback, useEffect, useState } from 'react';
import type { DeskLive } from '@/lib/deskLive';
import { fetchPlan } from '@/lib/planResult';
import { NEED, NEED_EACH, type PlatRec } from '@/lib/platLog';
import { callList, type CallLine, type CallScore } from '@/lib/voice/calls';
import { findCalls, namesToCheck } from '@/lib/voice/findCalls';

const px = (n: number) => n.toFixed(2), pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
const END: Record<string, string> = { target: 'Hit target', stop: 'Hit stop', close: 'Ran out of time', void: 'Not counted' };
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const read = async (init?: RequestInit) => { const r = await fetch('/api/admin/chart/calls', init); if (!r.ok) throw new Error('not read'); return r.json(); };
const bars = async (s: string, tf: string) => { const r = await fetch(`/api/admin/chart/bars?s=${encodeURIComponent(s)}&tf=${tf}`, { signal: AbortSignal.timeout(15_000) }); return r.ok ? (await r.json()).bars : null; };
const leg = (long: boolean, o: object = {}) => ({ c: 'Worth a look' as const, long, e: 100, st: long ? 97 : 103, tg: long ? 106 : 94, on: '2027-01-04', until: '2027-01-15', pT: 38, pS: 50, no: 'Sample reason: resistance sits before the target', ...o });
const SAMPLE: PlatRec[] = [{ s: 'AAAA', at: 3, live: true, bar: 1, end: 78, swing: leg(true) }, { s: 'BBBB', at: 2, live: true, bar: 1, end: 78, day: leg(false, { x: 'target', p: 6 }) }, { s: 'CCCC', at: 1, live: true, bar: 1, end: 78, day: leg(true, { x: 'stop', p: -3 }) }];

function Call({ c, onPick }: { c: CallLine; onPick: (s: string) => void }) {
  const cell = (k: string, v: string) => <span className="whitespace-nowrap"><span className="text-[var(--muted)]">{k}</span> {v}</span>;
  return (
    <li data-call={c.s} className="border-t border-[var(--line)] py-2.5 first:border-t-0">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px] tabular-nums text-[var(--text)]">
        <button type="button" onClick={() => onPick(c.s)} title={`Open the ${c.s} chart`} className="w-14 text-left font-semibold hover:text-[var(--accent)]">{c.s}</button>
        <span className={`w-24 font-semibold ${c.long ? 'text-[var(--up)]' : 'text-[var(--down)]'}`}>{c.long ? 'Long' : 'Short'}<span className="font-normal text-[var(--muted)]"> {c.kind}</span></span>
        {cell('Entry', px(c.e))}{cell('Stop', px(c.st))}{cell('Target', px(c.tg))}
        <span className="ml-auto whitespace-nowrap text-[var(--muted)]">{day(c.on)} · {c.x ? <>{END[c.x]}{c.x !== 'void' && <b className={`ml-1 font-semibold ${(c.p ?? 0) >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]'}`}>{pct(c.p ?? 0)}</b>}</> : 'Running'}</span>
      </div>
      {c.no && <p className="mt-0.5 text-[12px] leading-[1.5] text-[var(--muted)]">Against: {c.no}</p>}
    </li>
  );
}

export default function Recommendations({ desk, fixture, onPick }: { desk: DeskLive | null; fixture: boolean; onPick: (s: string) => void }) {
  const [list, setList] = useState<CallLine[] | null>(() => (fixture ? callList(SAMPLE) : null)), [score, setScore] = useState<CallScore | null>(null), [note, setNote] = useState(''), [step, setStep] = useState<[number, number] | null>(null);
  const load = useCallback(() => read().then((j: CallScore & { calls?: CallLine[] }) => { setList(j.calls ?? []); setScore(j); }, () => setNote('His calls could not be read. Open the Desk again to retry.')), []);
  useEffect(() => { if (!fixture) void load(); }, [fixture, load]);
  const check = async () => {
    setNote(''); setStep([0, 0]);
    const favorites: string[] = await fetch('/api/admin/chart/favorites').then(r => (r.ok ? r.json() : null)).then(j => (Array.isArray(j?.tickers) ? j.tickers : []), () => []), names = namesToCheck(desk, favorites);
    if (!names.length) { setStep(null); setNote('There are no names to check right now.'); return; }
    setStep([0, names.length]);
    const r = await findCalls(names, { plan: s => fetchPlan(s, false), bars, add: rec => read({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rec) }) }, n => setStep([n, names.length])), yes = callList(r.recs).length;
    await load(); setStep(null);
    setNote(`Checked ${r.checked - r.failed.length} of ${names.length}: ${yes ? `${yes} long or short` : 'he passed on all of them'}.${r.failed.length ? ` Could not check ${r.failed.join(', ')}.` : ''}${yes ? ' Only his first call on a stock each day is kept.' : ''}`);
  };
  const sides = score && (['day', 'swing'] as const).map(k => { const [y, , n] = score[k].rows; return { k, n: y.n, few: score[k].done < NEED || y.n < NEED_EACH || n.n < NEED_EACH, avg: y.avg, gap: y.avg - n.avg }; }).filter(x => x.n);
  return (
    <section className="mt-6" data-recommendations>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="text-[15px] font-semibold text-[var(--text)]">Baxtor’s recommendations</h3>
        <button type="button" disabled={!!step || fixture} onClick={() => void check()} title="Works out a full plan for the Desk’s ideas, the biggest gaps with news, and your Favorites: up to 8 names" className="ml-auto h-8 rounded-lg border border-[var(--line)] px-3 text-[13px] text-[var(--text)] hover:bg-[var(--raise)] disabled:opacity-60">{step ? (step[1] ? `Checking ${Math.min(step[0] + 1, step[1])} of ${step[1]}…` : 'Checking…') : 'Check today’s names'}</button>
      </div>
      <p className="mb-3 mt-1 text-[12px] leading-[1.5] text-[var(--muted)]">{sides?.length ? sides.map(x => `${x.k === 'day' ? 'Day trades' : 'Swings'}: ${x.n} finished, ${pct(x.avg)} on average${x.few ? ' (too few to judge)' : x.gap > 0 ? ', better than his passes' : ', no better than his passes'}`).join('. ') + '.' : 'No finished calls yet, so there is no score.'} His rules are not a proven edge.</p>
      {note && <p role="status" className="mb-3 text-[13px] text-[var(--text)]">{note}</p>}
      <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] px-4 py-1">
        {list?.length ? <ul>{list.slice(0, 10).map(c => <Call key={`${c.s}${c.on}${c.kind}`} c={c} onPick={onPick} />)}</ul> : <p className="py-2.5 text-[13px] leading-[1.5] text-[var(--muted)]">{list ? 'No long or short calls yet. Press “Check today’s names”, or ask Baxtor about a stock.' : 'Loading…'}</p>}
      </div>
    </section>
  );
}
