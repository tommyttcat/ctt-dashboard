'use client';

/* components/chart/PlanTrade.tsx — type a ticker, get a day trade on the Trading Desk (owner, 26 Dec 2026): the side, entry,
 * stop and target from lib/tradePlan, with the replay odds from lib/timeMachine. It never places an order. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Replay } from '@/lib/timeMachine';
import type { Suggestion } from '@/lib/tradePlan';
import { setDeskPlan } from '@/lib/chart/deskPlan';

export interface PlanSeed { s: string; n: number }
interface Result { s: string; name: string; basis: string; day: string; asIf: boolean; from: string; close: string; minute: number | null; closeMin: number; earnings: string | null; plan: Suggestion; r: Replay }

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
const sample = (s: string): Result => ({ s, name: 'Sample stock', basis: '2026-12-24', day: '2099-01-02', asIf: true, from: '10:00 AM', close: '4:00 PM', minute: null, closeMin: 960, earnings: null,
  plan: { long: true, entry: 38.25, stop: 37.12, target: 39.86, agree: 2, votes: [{ up: true, text: 'Above the day’s open, $37.90' }, { up: false, text: 'Below the prior close, $38.60' }, { up: true, text: 'Above its 20-day average, $36.44' }] },
  r: { days: 61, n: 10000, barsLeft: 72, target: 38, stop: 52, neither: 10, green: 44, end: { mid: 38.1, lo: 33.74, hi: 42.67 }, real: { days: 61, target: 24, stop: 31, neither: 6 }, needs: 41, got: 42.2, verdict: 'Close to break-even: the odds give no edge either way.' } });

export default function PlanTrade({ seed, fixture, onPick }: { seed: PlanSeed | null; fixture: boolean; onPick: (s: string) => void }) {
  const [s, setS] = useState('');
  const [res, setRes] = useState<Result | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null), run = useRef(0);

  const go = useCallback(async (raw: string) => {
    const t = raw.trim().toUpperCase(), id = ++run.current;
    setRes(null);
    if (!t) { setBusy(false); setErr('Type a ticker first.'); return; }
    setErr('');
    if (fixture) { setRes(sample(t)); return; }
    setBusy(true);
    try {
      const r = await fetch(`/api/admin/chart/replay?s=${encodeURIComponent(t)}`), j = await r.json();
      if (id !== run.current) return;   // another ticker was typed while it ran
      if (r.ok) setRes(j as Result); else setErr(j.error || 'That did not work. Try again.');
    } catch { if (id === run.current) setErr('That did not work. Try again.'); }
    if (id === run.current) setBusy(false);
  }, [fixture]);

  const [used, setUsed] = useState(0);
  if (seed && seed.n !== used) { setUsed(seed.n); setS(seed.s); }
  useEffect(() => {
    if (!seed) return;
    box.current?.scrollIntoView({ block: 'start' });
    const t = setTimeout(() => void go(seed.s), 0);
    return () => clearTimeout(t);
  }, [seed, go]);

  const p = res?.plan, r = res?.r;
  const notes = !res || !p || !r ? [] : [
    p.agree < 3 ? 'The trend signals disagree. In past SOXL and SOXS days, a split like this made about nothing.' : null,
    res.earnings ? `Reports earnings ${res.earnings === res.basis ? 'today' : `on ${dayName(res.earnings)}`}. It can gap past any stop.` : null,
    res.minute != null && res.minute < 585 ? 'The first 15 minutes are the wildest of the day. Fills can be poor.' : null,
    res.minute != null && res.minute >= res.closeMin - 30 ? 'Less than 30 minutes left for a day trade to work.' : null,
  ].filter((x): x is string => !!x);

  return (
    <section ref={box} className="mt-6 scroll-mt-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
      <h3 className="text-[15px] font-semibold text-[var(--text)]">Plan a day trade</h3>
      <form onSubmit={e => { e.preventDefault(); void go(s); }} className="mt-3 flex gap-2">
        <input aria-label="Ticker" placeholder="Ticker" value={s} onChange={e => { run.current++; setBusy(false); setS(e.target.value.toUpperCase()); setRes(null); setErr(''); }} onKeyDown={e => e.stopPropagation()}
          autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={10}
          className="h-10 w-full min-w-0 max-w-[220px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-[16px] text-[var(--text)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--accent)]" />
        <button type="submit" disabled={busy} className="h-10 shrink-0 rounded-lg bg-[var(--accent)] px-4 text-[14px] font-semibold text-white disabled:opacity-60">{busy ? 'Working…' : 'Get a plan'}</button>
      </form>
      {err && <p role="alert" className="mt-3 text-[13px] text-[var(--down)]">{err}</p>}
      {res && p && r && (
        <div className="mt-4">
          <p className="text-[17px] font-semibold text-[var(--text)]"><span className={p.long ? 'text-[var(--up)]' : 'text-[var(--down)]'}>{p.long ? 'Long' : 'Short'}</span> {res.s} <span className="text-[13px] font-normal text-[var(--muted)]">{res.name}</span></p>
          <p className="text-[12px] text-[var(--muted)]">{res.asIf ? `Market is closed. Priced from ${dayName(res.basis)}, as if entered at ${res.from} ET. Run it again after the open.` : `From ${res.from} to ${res.close} ET today.`}</p>
          <dl className="mt-3 grid grid-cols-3 gap-3">
            {([['Entry', p.entry, 'text-[var(--text)]'], ['Stop', p.stop, 'text-[var(--down)]'], ['Target', p.target, 'text-[var(--up)]']] as const).map(([k, v, c]) => (
              <div key={k} className="min-w-0"><dt className="text-[12px] text-[var(--muted)]">{k}</dt><dd className={`text-[20px] font-semibold tabular-nums ${c}`}>{money(v)}</dd></div>
            ))}
          </dl>
          <p className="mt-2 text-[13px] leading-[1.5] text-[var(--text)]">Every 100 shares risks {money(100 * Math.abs(p.entry - p.stop))} to make {money(100 * Math.abs(p.target - p.entry))}.</p>
          <button onClick={() => { setDeskPlan(res.s, { day: res.day, long: p.long, entry: p.entry, stop: p.stop, target: p.target }); onPick(res.s); }}
            className="mt-3 h-10 rounded-lg border border-[var(--line2)] px-4 text-[14px] font-medium text-[var(--text)] hover:bg-[var(--raise)]">Show on chart</button>

          <h4 className="mt-4 text-[13px] font-semibold text-[var(--text)]">Why {p.long ? 'long' : 'short'}: {p.agree} of 3 agree</h4>
          <ul className="mt-1 space-y-1">{p.votes.map(v => <li key={v.text} className="flex gap-2 text-[13px] leading-[1.45] text-[var(--text)]"><span aria-hidden className={`shrink-0 font-semibold ${v.up === p.long ? 'text-[var(--up)]' : 'text-[var(--down)]'}`}>{v.up === p.long ? '+' : '−'}</span>{v.text}</li>)}</ul>

          <h4 className="mt-4 text-[13px] font-semibold text-[var(--text)]">Odds from {r.days} past days</h4>
          <dl className="mt-1 grid grid-cols-3 gap-3">
            {([['Target first', r.target, r.real.target], ['Stop first', r.stop, r.real.stop], ['Neither', r.neither, r.real.neither]] as const).map(([k, v, real]) => (
              <div key={k} className="min-w-0"><dt className="text-[12px] text-[var(--muted)]">{k}</dt><dd><span className="text-[17px] font-semibold tabular-nums text-[var(--text)]">{Math.round(v)}%</span><span className="block text-[12px] text-[var(--muted)]">{real} of {r.real.days} real days</span></dd></div>
            ))}
          </dl>
          <p className="mt-2 text-[13px] leading-[1.5] text-[var(--text)]">{r.verdict}</p>
          {notes.length > 0 && <ul className="mt-3 space-y-1">{notes.map(w => <li key={w} className="flex gap-2 text-[13px] leading-[1.45] text-[var(--text)]"><span aria-hidden className="shrink-0 font-semibold text-[var(--warn)]">!</span>{w}</li>)}</ul>}
          <p className="mt-3 text-[12px] leading-[1.5] text-[var(--muted)]">The stop and target come from how far {res.s} normally moves in the time left. The side only follows the current trend, and it does not read the news. No order is placed.</p>
        </div>
      )}
    </section>
  );
}
