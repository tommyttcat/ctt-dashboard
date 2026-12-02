'use client';

/* components/chart/EconPane.tsx — today's economic releases and what's next, beside New listings (owner, 2 Dec 2026).
 * Same feed as the dashboard's Key Events card (lib/cardsBus 'keyEvents'); no requests of its own. Medium and high
 * impact only; times are New York. */

import React, { useEffect, useState } from 'react';
import { subscribeData } from '@/lib/cardsBus';
import { parseEtDateTime, etDayKey, type EconEvent } from '@/lib/summary/insights';
import SidePane from './SidePane';

type Ev = EconEvent & { unit?: string | null };
type Row = Ev & { dayKey: string; minutes: number | null };
const fx = (event: string, d: number, at: string, impact: 'High' | 'Medium', actual: number | null, estimate: number | null, previous: number | null, unit: string | null): Ev =>
  ({ event, date: `${etDayKey(d)} ${at}:00`, country: 'US', currency: 'USD', actual, previous, estimate, impact, unit });
const FIXTURE: Ev[] = [
  fx('ADP Employment Change (Nov)', 0, '08:15', 'High', 76, 80, 67, 'K'), fx('EIA Crude Oil Stocks Change', 0, '10:30', 'Medium', 3.288, -0.4, 1.109, 'M'),
  fx('Fed Beige Book', 0, '23:58', 'High', null, null, null, null),
  fx('Initial Jobless Claims (Nov/28)', 1, '08:30', 'High', null, 195, 189, 'K'), fx('ISM Services PMI (Nov)', 1, '10:00', 'High', null, 54.5, 54.5, null),
];
const clock = (min: number | null) => (min == null ? '' : `${Math.floor(min / 60) % 12 || 12}:${String(min % 60).padStart(2, '0')} ${min >= 720 ? 'PM' : 'AM'}`);
const val = (v: number | null, unit?: string | null) => (v == null ? '—' : `${v}${unit && unit.length <= 2 ? unit : ''}`);
const dayName = (k: string) => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
const dayNo = (k: string) => Date.parse(`${k}T00:00:00Z`) / 86_400_000;

export default function EconPane({ fixture }: { fixture: boolean }) {
  const [live, setLive] = useState<Ev[] | null>(null);
  useEffect(() => (fixture ? undefined : subscribeData<{ econ: Ev[] }>('keyEvents', v => setLive(v?.econ ?? null))), [fixture]);
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(id); }, []);   // the countdown

  const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const nowMin = et.getHours() * 60 + et.getMinutes(), today = etDayKey(0);
  const rows: Row[] = ((fixture ? FIXTURE : live) ?? []).map(e => ({ ...e, ...parseEtDateTime(e.date) })).filter(e => e.dayKey >= today && e.impact !== 'Low')
    .sort((a, b) => a.date.localeCompare(b.date) || (a.impact === b.impact ? 0 : a.impact === 'High' ? -1 : 1));
  const away = (r: Row) => (dayNo(r.dayKey) - dayNo(today)) * 1440 + (r.minutes ?? 0) - nowMin;
  const first = rows.find(r => away(r) > 0 && r.actual == null);
  const next = first ? rows.filter(r => r.date === first.date) : [];
  const mins = first ? away(first) : 0;
  const when = !first ? '' : first.dayKey === today ? `${clock(first.minutes)} · in ${mins >= 60 ? `${Math.floor(mins / 60)}h ` : ''}${mins % 60}m` : `${dayName(first.dayKey)} ${clock(first.minutes)}`;
  const todays = rows.filter(r => r.dayKey === today);
  const later = first ? rows.filter(r => r.date > first.date && r.dayKey > today && r.impact === 'High').slice(0, 8) : [];

  const line = (r: Row, lead: string, i: number, done: boolean) => (
    <div key={`${r.date}${r.event}${i}`} className="flex items-baseline gap-2 px-2.5 py-[2px] tabular-nums" title={`${r.event}\nActual ${val(r.actual, r.unit)} · expected ${val(r.estimate, r.unit)} · before ${val(r.previous, r.unit)}`}>
      <span className="w-[62px] shrink-0 whitespace-nowrap text-[var(--faint)]">{lead}</span>
      <span className={`min-w-0 flex-1 truncate ${r.impact === 'High' ? 'font-semibold text-[var(--text)]' : 'text-[var(--muted)]'}`}>{r.event}</span>
      <span className="shrink-0 whitespace-nowrap text-[var(--muted)]">
        {r.actual != null ? <><b className="font-semibold text-[var(--text)]">{val(r.actual, r.unit)}</b>{r.estimate != null && ` vs ${val(r.estimate, r.unit)}`}</> : done ? 'out' : r.estimate != null ? `exp ${val(r.estimate, r.unit)}` : ''}
      </span>
    </div>
  );
  const head = (t: string, extra?: string) => <div className="flex gap-2 px-2.5 pt-1 pb-0.5 text-[var(--faint)]"><span>{t}</span>{extra && <span className="text-[var(--accent)]">{extra}</span>}</div>;

  return (
    <SidePane id="ctt_chart_econ_w" width={0.23} title="Economic events" sub="ET">
      {!fixture && live == null ? <p className="px-2.5 py-2 text-[var(--muted)]">Loading the calendar…</p> : rows.length === 0 ? <p className="px-2.5 py-2 text-[var(--muted)]">No events on the calendar.</p> : <>
        {next.length > 0 && <div className="mb-1 bg-[var(--accent-soft)] pb-1">{head('Next', when)}{next.map((r, i) => line(r, '', i, false))}</div>}
        {head('Today')}
        {todays.length === 0 ? <p className="px-2.5 text-[var(--muted)]">Nothing big today.</p> : todays.map((r, i) => line(r, clock(r.minutes), i, away(r) <= 0))}
        {later.length > 0 && <>{head('Coming up')}{later.map((r, i) => line(r, `${dayName(r.dayKey)} ${clock(r.minutes).replace(' ', '').replace('AM', 'a').replace('PM', 'p')}`, i, false))}</>}
      </>}
    </SidePane>
  );
}
