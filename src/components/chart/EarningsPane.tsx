'use client';

/* components/chart/EarningsPane.tsx — the Earnings tab in the Trading Desk's Market feed (components/chart/MarketFeed) (owner, 2 Dec 2026): big companies
 * ($20B+) reporting today and tomorrow, largest first, with EPS and revenue against the forecast. Same feed as the
 * dashboard (lib/cardsBus 'keyEvents'), which can be 4 hours old, so today's waiting names are checked every 2 minutes
 * (api/admin/chart/earnings?out=). Once reported: green = beat, red = missed, amber = in line. */

import React, { useEffect, useState } from 'react';
import { subscribeData } from '@/lib/cardsBus';
import { poll } from '@/lib/poll';
import { etDayKey, type EarningsEvent } from '@/lib/summary/insights';
import { FIXTURE, earningsResult, type KeyEvents } from './TodayEvents';

type Row = EarningsEvent & { revenueActual?: number | null; mktCap?: number | null };
type Result = 'beat' | 'miss' | 'inline' | null;
const COLS = 'grid grid-cols-[40px_minmax(0,1fr)_32px_47px_47px_47px] items-baseline gap-x-1 px-2.5';
const eps = (v?: number | null) => (v == null ? '–' : v.toFixed(2));
const rev = (v?: number | null) => (v == null ? '–' : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(v >= 1e11 ? 0 : v >= 1e10 ? 1 : 2)}B` : `$${(v / 1e6).toFixed(0)}M`);
const tone = (r: Result) => (r === 'beat' ? 'var(--up)' : r === 'miss' ? 'var(--down)' : r === 'inline' ? 'var(--warn)' : 'var(--faint)');
const WORD: Record<string, string> = { beat: 'Beat', miss: 'Miss', inline: 'In line' };
/** Revenue against the forecast; within 0.1% is in line. */
function revResult(e: Row): Result {
  if (e.revenueActual == null || !e.revenueEstimated) return null;
  const d = e.revenueActual / e.revenueEstimated - 1;
  return Math.abs(d) < 0.001 ? 'inline' : d > 0 ? 'beat' : 'miss';
}

export default function EarningsBody({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [live, setLive] = useState<KeyEvents | null>(null);
  useEffect(() => (fixture ? undefined : subscribeData<KeyEvents>('keyEvents', setLive)), [fixture]);
  const ev = fixture ? FIXTURE : live;
  // Today's big names the shared list still shows as waiting: ask whether they are out, until they all are.
  const [out, setOut] = useState<Record<string, Pick<Row, 'epsActual' | 'epsEstimated' | 'revenueActual'> & { revenueEstimated: number | null }>>({});
  const ask = fixture ? '' : ((live?.earnings ?? []) as Row[]).filter(e => (e.importance ?? 0) >= 7 && e.epsActual == null && String(e.date).slice(0, 10) === etDayKey(0) && !out[e.symbol]).map(e => e.symbol).sort().join(',');
  useEffect(() => {
    if (!ask) return;
    let on = true;
    const look = () => fetch(`/api/admin/chart/earnings?out=${encodeURIComponent(ask)}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
      .then(j => { if (on && j?.out && Object.keys(j.out).length) setOut(o => ({ ...o, ...j.out })); }).catch(() => {});
    look();
    const stop = poll(look, 120_000);
    return () => { on = false; stop(); };
  }, [ask]);
  if (!ev) return <p className="px-2.5 py-2 text-[var(--muted)]">Loading…</p>;

  const today = etDayKey(0), tomorrow = etDayKey(1), in3 = etDayKey(3);
  const day = (e: Row) => String(e.date).slice(0, 10);
  const all = ((ev.earnings ?? []) as Row[]).map(e => {
    const o = e.epsActual == null && day(e) === today ? out[e.symbol] : null;
    if (!o) return e;
    const est = o.epsEstimated ?? e.epsEstimated ?? null;
    return { ...e, epsActual: o.epsActual, epsEstimated: est, revenueActual: o.revenueActual, revenueEstimated: o.revenueEstimated ?? e.revenueEstimated, epsSurprisePct: est ? Math.round(((o.epsActual! - est) / Math.abs(est)) * 10000) / 100 : null } as Row;
  });
  const big = all.filter(e => (e.importance ?? 0) >= 7).sort((a, b) => (b.mktCap ?? 0) - (a.mktCap ?? 0));
  const mine = all.find(e => e.symbol === current && day(e) >= today && day(e) <= in3);
  const date = (k: string) => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const days = [[today, 'Today'], [tomorrow, 'Tomorrow']] as const;

  const row = (e: Row) => {
    const r: Result = earningsResult(e), rr = revResult(e), pct = e.epsSurprisePct;
    return (
      <button key={e.symbol + e.date} onClick={() => onPick(e.symbol)} title={`Chart ${e.symbol}`}
        style={r ? { background: `color-mix(in srgb, ${tone(r)} 12%, transparent)`, boxShadow: `inset 2px 0 0 ${tone(r)}` } : undefined}
        className={`${COLS} w-full py-[1px] text-left hover:bg-[var(--panel)] ${e.symbol === current ? 'bg-[var(--accent-soft)]' : ''}`}>
        <span className="font-semibold" style={{ color: r ? tone(r) : 'var(--text)' }}>{e.symbol}</span>
        <span className="truncate" style={{ color: tone(r) }}>{r ? WORD[r] : 'Not out yet'}{r && r !== 'inline' && pct != null ? ` ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%` : ''}</span>
        <span className="text-right font-semibold" style={{ color: tone(r) }}>{eps(e.epsActual)}</span>
        <span className="text-right text-[var(--muted)]">{eps(e.epsEstimated)}</span>
        <span className="text-right font-semibold" style={{ color: tone(rr) }}>{rev(e.revenueActual)}</span>
        <span className="text-right text-[var(--muted)]">{rev(e.revenueEstimated)}</span>
      </button>
    );
  };

  return (
    <div className="tabular-nums leading-[1.5]">
      {mine && <p className="mx-2.5 mb-1 rounded-md bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] px-2 py-1 text-[var(--warn)]"><b>{current}</b> {mine.epsActual != null ? 'reported' : 'reports'} {day(mine) === today ? 'today' : day(mine) === tomorrow ? 'tomorrow' : `on ${day(mine).slice(5)}`}.</p>}
      <div className={`${COLS} text-[var(--faint)]`}>
        <span>Ticker</span><span>EPS result</span><span className="text-right">EPS</span><span className="text-right">Forecast</span><span className="text-right">Revenue</span><span className="text-right">Forecast</span>
      </div>
      {days.map(([k, word]) => {
        const list = big.filter(e => day(e) === k);
        return (
          <div key={k} className="pb-1.5">
            <div className="px-2.5 pt-1.5 pb-0.5 text-[var(--faint)]">{word} · {date(k)}</div>
            {list.length ? list.map(row) : <p className="px-2.5 text-[var(--muted)]">No big reports.</p>}
          </div>
        );
      })}
    </div>
  );
}
