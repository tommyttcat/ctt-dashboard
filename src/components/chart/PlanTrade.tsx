'use client';

/* components/chart/PlanTrade.tsx — "Plan a trade" on the Trading Desk (owner, 26 Dec 2026): shares from a maximum loss,
 * the Time Machine's odds (lib/timeMachine) and the pre-trade checks (lib/tradePlan). It never places an order. */

import React, { useEffect, useRef, useState } from 'react';
import { planProblem, type Replay } from '@/lib/timeMachine';
import { planWarnings, sizePlan } from '@/lib/tradePlan';

export interface PlanSeed { s: string; entry: string; stop: string; target: string; n: number }
interface Result { s: string; from: string; asIf: boolean; close: string; dayRange: number; minute: number | null; closeMin: number; r: Replay }
const LOSS_KEY = 'ctt_desk_max_loss';
const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sampleResult = (s: string, entry: number): Result => ({ s, from: '10:00 AM', asIf: true, close: '4:00 PM', dayRange: entry * 0.03, minute: null, closeMin: 960,
  r: { days: 59, n: 10000, barsLeft: 72, target: 29.5, stop: 25.6, neither: 44.9, green: 52.4, end: { mid: entry, lo: entry * 0.976, hi: entry * 1.026 }, real: { days: 59, target: 16, stop: 9, neither: 34 }, needs: 50, got: 53.5, verdict: 'Close to break-even: the odds give no edge either way.' } });

function Field({ label, value, on, go, num = true }: { label: string; value: string; on: (v: string) => void; go: () => void; num?: boolean }) {
  return (
    <label className="min-w-0 text-[12px] text-[var(--muted)]">{label}
      <input value={value} onChange={ev => on(ev.target.value)} onKeyDown={ev => { ev.stopPropagation(); if (ev.key === 'Enter') go(); }} inputMode={num ? 'decimal' : 'text'} autoCapitalize="characters" autoComplete="off" spellCheck={false}
        className="mt-1 block h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-[16px] tabular-nums text-[var(--text)] outline-none focus:border-[var(--accent)]" />
    </label>
  );
}

export default function PlanTrade({ seed, fixture }: { seed: PlanSeed | null; fixture: boolean }) {
  const [f, setF] = useState({ s: '', entry: '', stop: '', target: '' });
  const [maxLoss, setMaxLoss] = useState(() => { try { return localStorage.getItem(LOSS_KEY) ?? ''; } catch { return ''; } });
  const [res, setRes] = useState<Result | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null), run = useRef(0);
  const [used, setUsed] = useState(0);
  if (seed && seed.n !== used) { setUsed(seed.n); setF({ s: seed.s, entry: seed.entry, stop: seed.stop, target: seed.target }); setRes(null); setErr(''); }
  useEffect(() => { if (seed) { run.current++; box.current?.scrollIntoView({ block: 'start' }); } }, [seed]);

  const e = Number(f.entry), st = Number(f.stop), t = Number(f.target), loss = Number(maxLoss);
  const problem = planProblem(e, st, t), plan = problem ? null : sizePlan(e, st, t, loss);
  const set = (k: keyof typeof f, v: string) => { run.current++; setBusy(false); setF(p => ({ ...p, [k]: k === 's' ? v.toUpperCase() : v.replace(/[^0-9.]/g, '') })); setRes(null); setErr(''); };
  const go = async () => {
    if (!f.s) { setErr('Fill in the ticker.'); return; }
    if (problem) { setErr(problem); return; }
    if (fixture) { setRes(sampleResult(f.s, e)); return; }
    const id = ++run.current; setBusy(true); setErr(''); setRes(null);
    try {
      const r = await fetch(`/api/admin/chart/replay?s=${encodeURIComponent(f.s)}&entry=${e}&stop=${st}&target=${t}`), j = await r.json();
      if (id !== run.current) return;   // the plan changed while it ran
      if (r.ok) setRes(j); else setErr(j.error || 'The replay failed.');
    } catch { if (id === run.current) setErr('The replay failed. Try again.'); }
    if (id === run.current) setBusy(false);
  };
  const warn = plan ? planWarnings({ entry: e, plan: loss > 0 ? plan : { ...plan, shares: 1 }, minute: res?.minute ?? null, close: res?.closeMin, dayRange: res?.dayRange, stopFirst: res?.r.stop }) : [];
  const r = res?.r;
  return (
    <section ref={box} className="mt-6 scroll-mt-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
      <h3 className="text-[15px] font-semibold text-[var(--text)]">Plan a day trade</h3>
      <p className="mb-3 text-[12px] text-[var(--muted)]">Sizes it to the most you will lose, then replays the rest of the day 10,000 times. It never places an order.</p>
      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(104px,1fr))]">
        <Field label="Ticker" value={f.s} on={v => set('s', v)} go={go} num={false} />
        <Field label="Entry" value={f.entry} on={v => set('entry', v)} go={go} />
        <Field label="Stop" value={f.stop} on={v => set('stop', v)} go={go} />
        <Field label="Target" value={f.target} on={v => set('target', v)} go={go} />
        <Field label="Max loss ($)" value={maxLoss} on={v => { const c = v.replace(/[^0-9.]/g, ''); setMaxLoss(c); try { localStorage.setItem(LOSS_KEY, c); } catch { /* storage off */ } }} go={go} />
      </div>
      <button onClick={go} disabled={busy} className="mt-3 h-10 rounded-lg bg-[var(--accent)] px-4 text-[14px] font-semibold text-white disabled:opacity-60">{busy ? 'Replaying…' : 'Run the odds'}</button>
      {err && <p role="alert" className="mt-3 text-[13px] text-[var(--down)]">{err}</p>}
      {plan && (
        <p className="mt-3 text-[14px] leading-[1.5] text-[var(--text)]">
          {loss > 0 ? <><b className="font-semibold">{plan.shares.toLocaleString('en-US')} shares</b> {plan.long ? 'long' : 'short'}, about {money(plan.cost)}. Loses {money(plan.loss)} at the stop, makes {money(plan.gain)} at the target.</>
            : <>{plan.long ? 'Long' : 'Short'}: risks {money(plan.risk)} a share to make {money(plan.reward)}. Add a max loss to get the share count.</>}
        </p>
      )}
      {res && r && (
        <div className="mt-4 border-t border-[var(--line)] pt-3">
          <p className="text-[14px] font-semibold text-[var(--text)]">{r.verdict}</p>
          <p className="text-[12px] text-[var(--muted)]">{res.asIf ? `As if entered at ${res.from}` : `From ${res.from}`} to {res.close} ET, from {r.days} past days.</p>
          <dl className="mt-3 grid gap-3 grid-cols-[repeat(auto-fit,minmax(104px,1fr))]">
            {([['Target first', r.target, r.real.target, 'text-[var(--up)]'], ['Stop first', r.stop, r.real.stop, 'text-[var(--down)]'], ['Neither', r.neither, r.real.neither, 'text-[var(--text)]']] as const).map(([k, v, real, c]) => (
              <div key={k}><dt className="text-[12px] text-[var(--muted)]">{k}</dt><dd><span className={`text-[20px] font-semibold tabular-nums ${c}`}>{Math.round(v)}%</span><span className="block text-[12px] text-[var(--muted)]">{real} of {r.real.days} real days</span></dd></div>
            ))}
          </dl>
          <p className="mt-3 text-[13px] leading-[1.5] text-[var(--text)]">
            {r.got != null && <>When it hit one of them, the target came first {Math.round(r.got)}% of the time. It needs {Math.round(r.needs)}% to break even. </>}
            Nine in ten replays closed between {money(r.end.lo)} and {money(r.end.hi)}.
          </p>
          <p className="mt-2 text-[12px] leading-[1.5] text-[var(--muted)]">This shows whether the levels fit how the stock moves. It cannot tell you direction, and it knows nothing about today’s news. A gap can fill past the stop.</p>
        </div>
      )}
      {warn.length > 0 && <ul className="mt-3 space-y-1">{warn.map(w => <li key={w} className="flex gap-2 text-[13px] leading-[1.45] text-[var(--text)]"><span aria-hidden className="shrink-0 font-semibold text-[var(--warn)]">!</span>{w}</li>)}</ul>}
    </section>
  );
}
