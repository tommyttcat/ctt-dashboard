'use client';

/* components/chart/PlanTrade.tsx — Plan a Trade (owner, 26 Dec 2026): type a ticker, get a day trade and a swing trade, each
 * with a verdict, prices, reasons and its own chart button, plus what the data says. PLAT on a chart opens it on that ticker.
 * The rules live in lib/tradePlan, lib/swingPlan and lib/planRead. It never places an order. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HOLD } from '@/lib/swingPlan';
import { baseText, type ScanHit, type Verdict } from '@/lib/planRead';
import { wallText, type Wall } from '@/lib/planLevels';
import { CALL, chopText, dayLines, fetchPlan, swingLines, type PlanResult } from '@/lib/planResult';
import { setDeskPlan, type DeskPlan } from '@/lib/chart/deskPlan';
import { subscribeCards, type CardList } from '@/lib/cardsBus';

export interface PlanSeed { s: string; n: number }

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
const TIER = { green: 'passes', yellow: 'mixed', red: 'fails' } as const;
/* TapeDeck's names for the lists the route already reads from the scans themselves. */
const SAME = new Set(['Setups Summary', 'Daily Setups', 'Stocks in Play', '$Vol Scanner', '10/21', 'Swing', 'VCP', 'HRS', 'EP9M', '100-Bagger']);


function Points({ v }: { v: Verdict }) {
  return (
    <ul className="mt-3 space-y-1">
      {[...v.pros.map(t => ['+', t] as const), ...v.cons.map(t => ['−', t] as const)].map(([m, t]) => (
        <li key={t} className="flex gap-2 text-[13px] leading-[1.45] text-[var(--text)]"><span aria-hidden className={`w-2 shrink-0 font-semibold ${m === '+' ? 'text-[var(--up)]' : 'text-[var(--down)]'}`}>{m}</span><span className="min-w-0">{t}</span></li>
      ))}
    </ul>
  );
}

function Card({ title, note, v, side, plan, wall, path, chop, odds, why, onChart, children }: {
  title: string; note: string; v: Verdict | null; side: string; plan: { entry: number; stop: number; target: number } | null; wall?: Wall | null; path?: boolean; chop?: { warn: boolean; text: string } | null;
  odds: [string, number][]; why: string; onChart: () => void; children?: React.ReactNode;
}) {
  return (
    <article className="min-w-0 rounded-lg border border-[var(--line)] bg-[var(--bg)] p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-[15px] font-semibold text-[var(--text)]">{title}</h4>
        {v && <span className={`shrink-0 text-[15px] font-semibold ${CALL[v.call]}`}>{v.call}</span>}
      </div>
      <p className="text-[12px] text-[var(--muted)]">{note}</p>
      {v && plan && (path && wall !== undefined || chop) && <div className="mt-3 space-y-2 rounded-lg bg-[var(--raise)] px-3 py-2 text-[13px] leading-[1.45] text-[var(--text)]">
        {path && wall !== undefined && <p data-path><b className={`font-semibold ${wall ? 'text-[var(--warn)]' : 'text-[var(--up)]'}`}>{wall ? 'Level in the way.' : 'Clear path.'}</b> {wall ? wallText(wall, plan.target > plan.entry) : 'No chart level before the target.'}</p>}
        {chop && <p data-chop><b className={`font-semibold ${chop.warn ? 'text-[var(--warn)]' : 'text-[var(--text)]'}`}>{chop.warn ? 'VWAP chop.' : 'Chop check.'}</b> {chop.text}</p>}
      </div>}
      {!v || !plan ? <p className="mt-3 text-[13px] leading-[1.5] text-[var(--text)]">{why}</p> : (
        <>
          <Points v={v} />
          <dl className="mt-4 grid grid-cols-3 gap-3">
            {([[side, plan.entry, 'text-[var(--text)]'], ['Stop', plan.stop, 'text-[var(--down)]'], ['Target', plan.target, 'text-[var(--up)]']] as const).map(([k, p, c]) => (
              <div key={k} className="min-w-0"><dt className="text-[12px] text-[var(--muted)]">{k}</dt><dd className={`text-[17px] font-semibold tabular-nums ${c}`}>{money(p)}</dd></div>
            ))}
          </dl>
          {!path && wall !== undefined && <p className={`mt-2 text-[13px] leading-[1.5] ${wall ? 'text-[var(--warn)]' : 'text-[var(--muted)]'}`}>{wall ? wallText(wall, plan.target > plan.entry) : 'Clear path: no chart level before the target.'}</p>}
          <p className="mt-2 text-[13px] leading-[1.5] text-[var(--text)]">Every 100 shares risks {money(100 * Math.abs(plan.entry - plan.stop))} to make {money(100 * Math.abs(plan.target - plan.entry))}.</p>
          <p className="mt-1 text-[13px] leading-[1.5] tabular-nums text-[var(--muted)]">{odds.map(([k, n]) => `${k} ${Math.round(n)}%`).join(' · ')}</p>
          {children}
          <button onClick={onChart} className="mt-3 h-10 rounded-lg border border-[var(--line2)] px-4 text-[14px] font-medium text-[var(--text)] hover:bg-[var(--raise)]">Show on chart</button>
        </>
      )}
    </article>
  );
}

export default function PlanTrade({ seed, fixture, onPick }: { seed: PlanSeed | null; fixture: boolean; onPick: (s: string) => void }) {
  const [s, setS] = useState('');
  const [res, setRes] = useState<PlanResult | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [lists, setLists] = useState<CardList[]>([]);   // every list TapeDeck is showing, already in the page
  useEffect(() => subscribeCards(setLists), []);
  const box = useRef<HTMLElement>(null), run = useRef(0);

  const go = useCallback(async (raw: string) => {
    const t = raw.trim().toUpperCase(), id = ++run.current;
    setRes(null);
    if (!t) { setBusy(false); setErr('Type a ticker first.'); return; }
    setErr('');
    setBusy(true);
    const r = await fetchPlan(t, fixture);
    if (id !== run.current) return;   // another ticker was typed while it ran
    if (typeof r === 'string') setErr(r); else setRes(r);
    setBusy(false);
  }, [fixture]);

  const [used, setUsed] = useState(0);
  if (seed && seed.n !== used) { setUsed(seed.n); setS(seed.s); }
  useEffect(() => {
    if (!seed) return;
    box.current?.scrollIntoView({ block: 'start' });
    const t = setTimeout(() => void go(seed.s), 0);
    return () => clearTimeout(t);
  }, [seed, go]);

  const f = res?.facts, d = res?.day, w = res?.swing;
  const hits: ScanHit[] = !res || !f ? [] : [...f.scans, ...lists.filter(l => !SAME.has(l.label) && l.tickers.includes(res.s)).map(l => ({ label: l.label, tier: l.tiers[res.s] ?? null }))];
  const toChart = (p: DeskPlan) => { if (res) { setDeskPlan(res.s, p); onPick(res.s); } };
  const caution = !d || d.minute == null ? null : d.minute < 585 ? 'The first 15 minutes are the wildest of the day. Fills can be poor.' : d.minute >= d.closeMin - 30 ? 'Less than 30 minutes left for a day trade to work.' : null;

  return (
    <section ref={box} className="mt-6 scroll-mt-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
      <h3 className="text-[15px] font-semibold text-[var(--text)]">Plan a Trade</h3>
      <form onSubmit={e => { e.preventDefault(); void go(s); }} className="mt-3 flex gap-2">
        <input aria-label="Ticker" placeholder="Ticker" value={s} onChange={e => { run.current++; setBusy(false); setS(e.target.value.toUpperCase()); setRes(null); setErr(''); }} onKeyDown={e => e.stopPropagation()}
          autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={10}
          className="h-10 w-full min-w-0 max-w-[220px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-[16px] text-[var(--text)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--accent)]" />
        <button type="submit" disabled={busy} className="h-10 shrink-0 rounded-lg bg-[var(--accent)] px-4 text-[14px] font-semibold text-white disabled:opacity-60">{busy ? 'Working…' : 'Get a plan'}</button>
      </form>
      {err && <p role="alert" className="mt-3 text-[13px] text-[var(--down)]">{err}</p>}
      {res && f && (
        <div className="mt-4">
          <p className="text-[17px] font-semibold text-[var(--text)]">{res.s} <span className="tabular-nums">{money(res.price)}</span> <span className="text-[13px] font-normal text-[var(--muted)]">{res.name}</span></p>
          {!res.live && <p className="text-[12px] text-[var(--muted)]">Market is closed. Priced from {dayName(res.basis)}. Run it again after the open.</p>}
          <dl className="mt-3 space-y-1.5 text-[13px] leading-[1.45]">
            {([
              ['Volume', f.vol != null ? `${f.vol.toFixed(1)}x usual ${f.live ? 'for this time of day' : 'last session'}` : f.halfDay ? 'A half day, so volume can’t be compared with usual.' : 'No volume reading.'],
              ['News', f.news ? <>{f.news.text} <span className="text-[var(--muted)]">({f.news.when})</span>{f.news.url && <> <a href={f.news.url} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">Read it</a></>}</> : 'Nothing that explains a move in the last 5 days.'],
              ['Earnings', f.earnings ? dayName(f.earnings.date) : f.earningsChecked ? 'None in the next three weeks.' : 'The dates could not be checked.'],
              ['Scans', hits.length ? hits.map(h => (h.tier ? `${h.label} (${TIER[h.tier]})` : h.label)).join(', ') : f.hadScans ? 'Not on any of your scans or lists.' : 'The scans could not be read.'],
              ['Range', baseText(f.base)],
            ] as [string, React.ReactNode][]).map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-16 shrink-0 text-[var(--muted)]">{k}</dt><dd className="min-w-0 text-[var(--text)]">{v}</dd></div>)}
          </dl>
          <div className="mt-4 grid items-start gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))]">
            <Card title="Day trade" note={d ? (d.minute == null ? `As if entered at ${d.from} ET, out by the close` : `${d.from} to ${d.close} ET today`) : 'In and out the same day'} v={d ?? null} side={d?.plan.long === false ? 'Short at' : 'Buy at'} plan={d?.plan ?? null} wall={d?.wall} path chop={res.live && res.chop !== undefined ? chopText(res.chop) : null} why={res.dayWhy}
              odds={d ? [['Target first', d.r.target], ['Stop first', d.r.stop], ['Neither', d.r.neither]] : []} onChart={() => d && toChart(dayLines(d))}>
              {d && <p className="mt-1 text-[13px] leading-[1.5] text-[var(--text)]">{d.r.verdict}{caution && ` ${caution}`}</p>}
            </Card>
            <Card title="Swing trade" note={`Up to ${HOLD} trading days, buys only`} v={w ?? null} side="Buy at" plan={w?.plan ?? null} wall={w?.wall} why={res.swingWhy}
              odds={w ? [['Target first', w.plan.odds.target], ['Stop first', w.plan.odds.stop], ['Neither', w.plan.odds.neither]] : []} onChart={() => w && toChart(swingLines(w))} />
          </div>
          <p className="mt-3 text-[12px] leading-[1.5] text-[var(--muted)]">Stops and targets come from how far {res.s} normally moves, and the odds from its own past days. The verdict adds up the points shown and has not been tested. A chart holds one plan per ticker. No order is placed.</p>
        </div>
      )}
    </section>
  );
}
