'use client';

/* components/chart/EconPane.tsx — today's economic releases and what's next, the Economic events tab (owner, 2 Dec 2026).
 * Same feed as the dashboard's Key Events card (lib/cardsBus 'keyEvents'); no requests of its own. Medium and high
 * impact only; times are New York. */

import React, { useEffect, useState } from 'react';
import { subscribeData } from '@/lib/cardsBus';
import { poll } from '@/lib/poll';
import { parseEtDateTime, etDayKey, type EconEvent } from '@/lib/summary/insights';

type Ev = EconEvent & { unit?: string | null };
type Row = Ev & { dayKey: string; minutes: number | null };
const fx = (event: string, d: number, at: string, impact: 'High' | 'Medium', actual: number | null, estimate: number | null, previous: number | null, unit: string | null): Ev =>
  ({ event, date: `${etDayKey(d)} ${at}:00`, country: 'US', currency: 'USD', actual, previous, estimate, impact, unit });
const FIXTURE: Ev[] = [
  fx('ADP Employment Change (Nov)', 0, '08:15', 'High', 76, 80, 67, 'K'), fx('EIA Crude Oil Stocks Change', 0, '10:30', 'Medium', 3.288, -0.4, 1.109, 'M'),
  fx('MBA 30-Year Mortgage Rate (Nov/27)', 0, '07:00', 'Medium', 7.28, null, 7.38, '%'), fx('Unemployment Rate (Nov)', 0, '09:00', 'High', 4.3, 4.1, 4.1, '%'), fx('Factory Orders MoM (Oct)', 0, '10:00', 'Medium', 0.4, 0.4, 1.8, '%'),
  fx('Fed Beige Book', 0, '23:58', 'High', null, null, null, null),
  fx('Initial Jobless Claims (Nov/28)', 1, '08:30', 'High', null, 195, 189, 'K'), fx('ISM Services PMI (Nov)', 1, '10:00', 'High', null, 54.5, 54.5, null),
];
const clock = (min: number | null) => (min == null ? '' : `${Math.floor(min / 60) % 12 || 12}:${String(min % 60).padStart(2, '0')} ${min >= 720 ? 'PM' : 'AM'}`);
/** 3.288 M → 3.29M · 1720 K → 1.72M · 7.28 % → 7.28% */
const val = (v: number | null, unit?: string | null): string => {
  if (v == null) return '–';
  let n = v, u = unit && unit.length <= 2 ? unit : '';
  const up: Record<string, string> = { K: 'M', M: 'B', B: 'T' };
  while (Math.abs(n) >= 1000 && up[u]) { n /= 1000; u = up[u]; }
  const t = n.toFixed(Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2);
  return `${t.includes('.') ? t.replace(/\.?0+$/, '') : t}${u}`;
};
/** The period in brackets ("(Nov/28)") goes: it adds length, not meaning. */
const name = (e: string) => e.replace(/\s*\([^)]*\)\s*$/, '');
const HEADLINE = /^(Initial Jobless|Non ?farm Payrolls(?! Private)|Unemployment Rate|ADP|Fed |CPI|Core|GDP|PCE|ISM (Services|Manufacturing) PMI|Retail Sales|Michigan Consumer Sentiment)/i;
const rank = (r: EconEvent) => (r.impact === 'High' ? 0 : 2) + (HEADLINE.test(r.event) ? 0 : 1);
const dayNo = (k: string) => Date.parse(`${k}T00:00:00Z`) / 86_400_000;
const dayName = (k: string, weekday: 'short' | 'long' = 'short') => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { weekday, timeZone: 'UTC' });
const dayLabel = (k: string, today: string) => `${k === today ? 'Today' : dayNo(k) - dayNo(today) === 1 ? 'Tomorrow' : dayName(k, 'long')} · ${new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { weekday: k === today || dayNo(k) - dayNo(today) === 1 ? 'short' : undefined, month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
/* Colour of a result (owner, 2 Dec 2026): green = better for the economy than forecast, red = worse, amber = as forecast.
   No forecast → against the prior reading. Lower is better for joblessness, inflation and borrowing costs. Oil and gas
   stocks, auctions, Fed decisions and wages have no plain good or bad side, so they stay white. */
const NEUTRAL = /stocks change|inventor|auction|rate decision|interest rate|fed funds|hourly earnings|net positions|rig count|beige|balance sheet|crude|gasoline|distillate|natural gas|refinery|heating oil/i;
const LOWER_BETTER = /jobless|unemployment|\bU-6\b|job cuts|\bCPI\b|\bPPI\b|\bPCE\b|inflation|price index|\bprices\b|mortgage rate/i;
function verdict(r: EconEvent): { color: string; why: string } | null {
  const to = r.estimate ?? r.previous;
  if (r.actual == null || to == null || NEUTRAL.test(r.event)) return null;
  const than = r.estimate != null ? 'forecast' : 'the prior reading';
  if (Math.abs(r.actual - to) < 1e-9) return { color: 'var(--warn)', why: `Same as ${than}` };
  const better = LOWER_BETTER.test(r.event) ? r.actual < to : r.actual > to;
  return { color: better ? 'var(--up)' : 'var(--down)', why: `${better ? 'Better' : 'Worse'} than ${than}` };
}
const COLS = 'grid grid-cols-[53px_minmax(0,1fr)_40px_47px_40px] items-baseline gap-x-1.5 px-2.5';

export default function EconBody({ fixture }: { fixture: boolean }) {
  const [live, setLive] = useState<Ev[] | null>(null);
  useEffect(() => (fixture ? undefined : subscribeData<{ econ: Ev[] }>('keyEvents', v => setLive(v?.econ ?? null))), [fixture]);
  const [, tick] = useState(0);
  useEffect(() => poll(() => tick(n => n + 1), 30_000), []);   // the countdown

  const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const nowMin = et.getHours() * 60 + et.getMinutes(), today = etDayKey(0);
  const away = (r: Row) => (dayNo(r.dayKey) - dayNo(today)) * 1440 + (r.minutes ?? 0) - nowMin;
  // Today: medium and high. Later days: high only.
  const rows: Row[] = ((fixture ? FIXTURE : live) ?? []).map(e => ({ ...e, ...parseEtDateTime(e.date) }))
    .filter(e => e.dayKey >= today && (e.impact === 'High' || (e.impact === 'Medium' && e.dayKey === today)))
    .sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b) || a.event.localeCompare(b.event));
  const next = rows.find(r => away(r) > 0 && r.actual == null);
  const mins = next ? away(next) : 0;
  const more = next ? rows.filter(r => r.date === next.date).length - 1 : 0;
  const days = [...new Set([today, ...rows.map(r => r.dayKey)])].slice(0, 5);

  if (!fixture && live == null) return <p className="px-2.5 py-2 text-[var(--muted)]">Loading the calendar…</p>;
  return (
    <div className="tabular-nums leading-[1.5]">
      {next && (
        <div className="mx-2.5 mb-1.5 mt-0.5 flex items-baseline gap-2 border-b border-[var(--line)] pb-1.5">
          <span className="font-semibold text-[var(--accent)]">Next</span>
          <span className="min-w-0 truncate text-[var(--text)]">{name(next.event)}{more > 0 && <span className="text-[var(--muted)]"> +{more} more</span>}</span>
          <span className="ml-auto shrink-0 whitespace-nowrap text-[var(--muted)]">{next.dayKey === today ? `${clock(next.minutes)} · in ${mins >= 60 ? `${Math.floor(mins / 60)}h ` : ''}${mins % 60}m` : `${dayName(next.dayKey)} ${clock(next.minutes)}`}</span>
        </div>
      )}
      <div className={`${COLS} text-[var(--faint)]`}>
        <span>Time</span><span>Event</span><span className="text-right">Actual</span><span className="text-right">Forecast</span><span className="text-right">Prior</span>
      </div>
      {days.map(k => {
        const list = rows.filter(r => r.dayKey === k);
        return (
          <div key={k} className="pb-1.5">
            <div className="px-2.5 pt-1.5 pb-0.5 text-[var(--faint)]">{dayLabel(k, today)}</div>
            {list.length === 0 && <p className="px-2.5 text-[var(--muted)]">Nothing big today.</p>}
            {list.map((r, i) => {
              const isNext = !!next && r.date === next.date, past = away(r) <= 0, v = verdict(r);
              return (
                <div key={`${r.date}${r.event}`} className={`${COLS} py-[1px] ${isNext ? 'bg-[var(--accent-soft)]' : ''}`} title={v ? `${r.event}\n${v.why}` : r.event}>
                  <span className={`whitespace-nowrap ${isNext ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`}>{list[i - 1]?.date === r.date ? '' : clock(r.minutes)}</span>
                  <span className={`truncate ${r.impact === 'High' ? 'font-semibold text-[var(--text)]' : 'text-[var(--muted)]'}`}>{name(r.event)}</span>
                  <span className={`text-right ${r.actual != null ? 'font-semibold text-[var(--text)]' : 'text-[var(--faint)]'}`} style={v ? { color: v.color } : undefined}>{r.actual == null && !past ? '' : val(r.actual, r.unit)}</span>
                  <span className="text-right text-[var(--muted)]">{val(r.estimate, r.unit)}</span>
                  <span className="text-right text-[var(--muted)]">{val(r.previous, r.unit)}</span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
