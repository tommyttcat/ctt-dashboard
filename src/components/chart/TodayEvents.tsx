'use client';

/* components/chart/TodayEvents.tsx — the dashboard's Key Events card, on the CTT chart's right panel
 * (owner, 1 Dec 2026). Same data the card uses (MarketSummary → lib/cardsBus 'keyEvents'):
 * today's medium / high-impact economic releases with their ET times (▸ = not out yet), and the
 * big earnings reports today and tomorrow. If the charted ticker reports within 3 days it says so
 * first. Needs CardsHarvester mounted on the page.
 */

import React, { useEffect, useState } from 'react';
import { subscribeData } from '@/lib/cardsBus';
import { parseEtDateTime, etDayKey, type EconEvent, type EarningsEvent } from '@/lib/summary/insights';

export type KeyEvents = { econ: EconEvent[]; earnings: EarningsEvent[] };

export const FIXTURE: KeyEvents = {
  econ: [
    { event: 'ISM Manufacturing PMI', date: `${etDayKey(0)} 10:00:00`, country: 'US', currency: 'USD', actual: null, previous: 48.7, estimate: 49.0, impact: 'High' },
    { event: 'Construction Spending', date: `${etDayKey(0)} 10:00:00`, country: 'US', currency: 'USD', actual: 0.2, previous: 0.1, estimate: 0.1, impact: 'Medium' },
  ],
  earnings: [
    { symbol: 'MRVL', date: etDayKey(1), name: 'Marvell', importance: 9 },
    { symbol: 'CRM', date: etDayKey(0), name: 'Salesforce', importance: 9, epsActual: 2.61, epsEstimated: 2.44, epsSurprisePct: 7 },
    { symbol: 'OKTA', date: etDayKey(0), name: 'Okta', importance: 8, epsActual: 0.71, epsEstimated: 0.76, epsSurprisePct: -6.6 },
    { symbol: 'CRDO', date: etDayKey(1), name: 'Credo', importance: 7 },
  ],
};

/** EPS beat / miss / in line once reported; null before. */
export function earningsResult(e: EarningsEvent): 'beat' | 'miss' | 'inline' | null {
  if (e.epsActual == null || e.epsEstimated == null) return null;
  const d = e.epsActual - e.epsEstimated;
  return Math.abs(d) < 0.005 ? 'inline' : d > 0 ? 'beat' : 'miss';
}

const time = (min: number | null) => (min == null ? '' : `${Math.floor(min / 60) % 12 || 12}:${String(min % 60).padStart(2, '0')}${min >= 720 ? 'p' : 'a'}`);

export default function TodayEvents({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [ev, setEv] = useState<KeyEvents | null>(fixture ? FIXTURE : null);
  useEffect(() => { if (fixture) { setEv(FIXTURE); return; } return subscribeData<KeyEvents>('keyEvents', setEv); }, [fixture]);

  const today = etDayKey(0), tomorrow = etDayKey(1), in3 = etDayKey(3);
  const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const nowMin = et.getHours() * 60 + et.getMinutes();

  const econ = (ev?.econ ?? [])
    .map(e => ({ ...e, ...parseEtDateTime(e.date) }))
    .filter(e => e.dayKey === today && e.impact !== 'Low')
    .sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0));
  const earn = (ev?.earnings ?? [])
    .filter(e => { const d = String(e.date).slice(0, 10); return (d === today || d === tomorrow) && (e.importance ?? 0) >= 7; })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const mine = (ev?.earnings ?? []).find(e => e.symbol === current && String(e.date).slice(0, 10) >= today && String(e.date).slice(0, 10) <= in3);

  return (
    <section className="px-4 py-4 border-b border-[var(--line)] text-[12px] leading-[1.55]">
      <h3 className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Today</h3>
      {mine && (
        <div className="mb-2.5 rounded-lg px-3 py-2 bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] text-[var(--warn)]">
          <b>{current}</b> reports {String(mine.date).slice(0, 10) === today ? 'today' : String(mine.date).slice(0, 10) === tomorrow ? 'tomorrow' : `on ${String(mine.date).slice(5, 10)}`}.
        </div>
      )}
      {!ev ? <p className="text-[var(--muted)]">Loading the calendar…</p> : (
        <>
          {econ.length === 0 ? <p className="text-[var(--muted)]">No notable economic releases today.</p> : econ.map((e, i) => {
            const ahead = (e.minutes ?? 0) > nowMin;
            return (
              <div key={i} className="grid grid-cols-[44px_1fr_auto] gap-2 py-0.5 tabular-nums">
                <span className={ahead ? 'text-[var(--text)]' : 'text-[var(--faint)]'}>{ahead ? '▸ ' : ''}{time(e.minutes)}</span>
                <span className={`truncate ${e.impact === 'High' ? 'font-medium' : 'text-[var(--muted)]'}`} title={`${e.event} · est ${e.estimate ?? '—'} · prev ${e.previous ?? '—'}`}>{e.event}</span>
                <span className="text-[var(--muted)]">{e.actual != null ? e.actual : e.estimate != null ? `est ${e.estimate}` : ''}</span>
              </div>
            );
          })}
          {earn.length > 0 && (
            <div className="mt-2.5">
              <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)] mb-1">Earnings</div>
              <div className="flex flex-wrap gap-1.5">
                {earn.map(e => {
                  /* Beat / miss once reported (owner, 1 Dec 2026): EPS actual vs estimate — green beat,
                     red miss, amber in line; not out yet stays plain. */
                  const r = earningsResult(e);
                  const when = String(e.date).slice(0, 10) === today ? 'today' : 'tomorrow';
                  const tip = `${e.name} · ${when}` + (r ? ` · EPS ${e.epsActual} vs ${e.epsEstimated} est${e.epsSurprisePct != null ? ` (${e.epsSurprisePct >= 0 ? '+' : ''}${e.epsSurprisePct.toFixed(1)}%)` : ''} — ${r === 'beat' ? 'beat' : r === 'miss' ? 'miss' : 'in line'}` : ' · not reported yet');
                  const tone = r === 'beat' ? 'var(--up)' : r === 'miss' ? 'var(--down)' : r === 'inline' ? 'var(--warn)' : null;
                  return (
                    <button key={e.symbol + e.date} onClick={() => onPick(e.symbol)} title={tip}
                      style={tone && e.symbol !== current ? { color: tone, background: `color-mix(in srgb, ${tone} 13%, transparent)` } : undefined}
                      className={`px-2 h-6 rounded-md text-[11px] font-medium tabular-nums ${e.symbol === current ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] hover:brightness-125'}`}>
                      {e.symbol}<span className="ml-1 opacity-60">{when === 'today' ? 'T' : 'T+1'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
