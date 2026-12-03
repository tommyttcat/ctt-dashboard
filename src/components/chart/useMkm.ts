'use client';

/* components/chart/useMkm.ts — MKM for the QQQ chart's VPCI (owner, 3 Dec 2026: "fix the blank MKM on QQQ").
 *
 * The scorecard's own MKM needs a daily history that is gone from the database (athi_atlo_history). TradingView's VPCI works MKM
 * out on the chart's timeframe; this does the same from our ATHI / ATLO counts (lib/breadth/athi, mkmSeries): the last five
 * sessions, 3 / 5 / 15-minute bars. A 45m, 65m, daily or weekly chart reads 15-minute bars — too few of its own.
 *
 * Cost: only while a QQQ chart is open and the tab is visible: today's samples once a minute (1 KV LRANGE, browser-cached 30 s),
 * past sessions once (browser-cached a day). Owner only, flat in subscribers. */

import { useEffect, useMemo, useState } from 'react';
import { poll, pollMs } from '@/lib/poll';
import { isTradingDay } from '@/lib/marketCalendar';
import { bucketSamples, mkmSeries, type Sample } from '@/lib/breadth/athi';
import { mkmCellTone } from '@/lib/indicators/marketScorecard';

const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
function lastSessions(n: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n && i < 20; i++) { const d = etDay(Date.now() - i * 86_400_000); if (isTradingDay(d)) out.unshift(d); }
  return out;
}

export interface MkmRead { mkm: number | null; mkmSignal: number; mkmRising: boolean; mkmTone: string | null; bar: number }
/** The last reading of MKM on `min`-minute bars (3, 5 or 15; anything else reads 15). Pure. */
export function mkmOf(days: Record<string, Sample[]>, min: number): MkmRead | null {
  const bar = min === 3 || min === 5 ? min : 15;
  const bars = Object.keys(days).sort().flatMap(d => bucketSamples(d, days[d], bar));
  const { mkm, signal } = mkmSeries(bars), n = bars.length, v = mkm[n - 1], p = mkm[n - 2], s = signal[n - 1];
  if (v == null || s == null) return null;
  const rising = p != null ? v > p : v > s;
  return { mkm: v, mkmSignal: s, mkmRising: rising, mkmTone: mkmCellTone(v, s, rising), bar };
}

export function useMkm(on: boolean, min: number): MkmRead | null {
  const [days, setDays] = useState<Record<string, Sample[]>>({});
  useEffect(() => {
    if (!on) return;
    let stale = false;
    const load = (d: string) => fetch(`/api/admin/chart/athi?d=${d}`).then(r => (r.ok ? r.json() : null)).then(j => {
      if (!stale && Array.isArray(j?.samples)) setDays(prev => ({ ...prev, [d]: j.samples as Sample[] }));
    }).catch(() => {});
    const dates = lastSessions(5), today = etDay(Date.now());
    dates.forEach(load);
    const stop = dates.includes(today) ? poll(() => load(today), pollMs.marketHours(60_000, 900_000)) : () => {};
    return () => { stale = true; stop(); };
  }, [on]);
  return useMemo(() => (on ? mkmOf(days, min) : null), [on, days, min]);
}
