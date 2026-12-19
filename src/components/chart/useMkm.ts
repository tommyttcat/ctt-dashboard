'use client';

/* components/chart/useMkm.ts — MKM for VPCI (owner, 3 Dec 2026: "fix the blank MKM on QQQ", then "all tickers").
 *
 * The scorecard's own MKM needs a daily history that is gone from the database (athi_atlo_history). TradingView's VPCI works MKM
 * out on the chart's timeframe; this does the same from our ATHI / ATLO counts (lib/breadth/athi, mkmSeries): the last five
 * sessions, 3 / 5 / 15-minute bars. A 45m, 65m, daily or weekly chart reads 15-minute bars — too few of its own.
 *
 * Cost: one request a minute for the whole page while a chart with VPCI is open and the tab is visible: today's samples (1 KV
 * LRANGE, browser-cached 30 s); past sessions once (browser-cached a day). Owner only, flat in subscribers. The phone asks on every
 * ticker since 19 Dec 2026 (it shows the full Day Trader set, MKM included). */

import { useMemo, useSyncExternalStore } from 'react';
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

export interface MkmRead { mkm: number | null; mkmSignal: number; mkmRising: boolean; mkmTone: string | null; bar: number;
  /** MKT as TradingView's VPCI has it (owner, 11 Dec 2026: "we need MKT to match TV"): stocks at today's high ÷ (at today's high +
      at today's low) × 100 on the last bar, and the bar before for the arrow. */
  mkt?: { v: number; prev: number | null; h: number; l: number } }
/** The last reading of MKM on `min`-minute bars (3, 5 or 15; anything else reads 15). Pure. */
export function mkmOf(days: Record<string, Sample[]>, min: number): MkmRead | null {
  const bar = min === 3 || min === 5 ? min : 15;
  const bars = Object.keys(days).sort().flatMap(d => bucketSamples(d, days[d], bar));
  const { mkm, signal } = mkmSeries(bars), n = bars.length, v = mkm[n - 1], p = mkm[n - 2], s = signal[n - 1];
  if (v == null || s == null) return null;
  const rising = p != null ? v > p : v > s;
  const pct = (b: { h: number; l: number } | undefined) => (b && b.h + b.l > 0 ? (b.h / (b.h + b.l)) * 100 : null);
  const last = bars[n - 1], mv = pct(last);
  return { mkm: v, mkmSignal: s, mkmRising: rising, mkmTone: mkmCellTone(v, s, rising), bar, ...(mv != null ? { mkt: { v: mv, prev: pct(bars[n - 2]), h: last.h, l: last.l } } : {}) };
}

/* One set of samples for the whole page: every chart pane reads it, one request a minute in all. */
let days: Record<string, Sample[]> = {};
const EMPTY: Record<string, Sample[]> = {};
const subs = new Set<() => void>();
let stopAll: (() => void) | null = null;

function begin(): () => void {
  let stale = false;
  const load = (d: string) => fetch(`/api/admin/chart/athi?d=${d}`).then(r => (r.ok ? r.json() : null)).then(j => {
    if (!stale && Array.isArray(j?.samples)) { days = { ...days, [d]: j.samples as Sample[] }; subs.forEach(f => f()); }
  }).catch(() => {});
  let today = etDay(Date.now());
  lastSessions(5).forEach(load);
  const stop = poll(() => {
    const d = etDay(Date.now());
    if (d !== today) { today = d; const keep = lastSessions(5); days = Object.fromEntries(Object.entries(days).filter(([k]) => keep.includes(k))); keep.forEach(load); }   // left open overnight
    else if (isTradingDay(d)) load(d);
  }, pollMs.marketHours(60_000, 900_000));
  return () => { stale = true; stop(); };
}
function subscribe(f: () => void): () => void {
  subs.add(f);
  stopAll ??= begin();
  return () => { subs.delete(f); if (!subs.size && stopAll) { stopAll(); stopAll = null; } };
}
const idle = () => () => {};

export function useMkm(on: boolean, min: number): MkmRead | null {
  const got = useSyncExternalStore(on ? subscribe : idle, () => (on ? days : EMPTY), () => EMPTY);
  return useMemo(() => (on ? mkmOf(got, min) : null), [on, got, min]);
}
