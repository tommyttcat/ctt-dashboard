'use client';
/* components/chart/useDeskAlerts.ts — pop-ups for the Trading Desk's names (lib/chart/deskWatch), shown by AlertToasts beside the
 * price alerts. Runs in both apps while TapeDeck is open and in sight, 4:00-16:00 ET on trading days.
 *
 * Cost: names on a chart use the prices the chart already has; the rest share one FMP call every 5 s (~75 bytes a name, at most 14
 * names: under 0.5 GB a month). No KV. The day's state is kept in this browser, so each screen alerts on its own. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useDesk } from '@/lib/chart/deskFeed';
import { emptyWatch, onList, onPrice, type DeskEvent, type WatchState } from '@/lib/chart/deskWatch';
import { isCharted, noteTurns, onTurn, turnFavs, type TurnEvent } from '@/lib/chart/turnWatch';
import { tapTicks } from '@/lib/chart/liveTicks';
import { playAlert } from '@/lib/chart/fillSound';
import { etClock } from '@/lib/chart/indicators';
import { closeMinutes, isTradingDay } from '@/lib/marketCalendar';
import { poll } from '@/lib/poll';
import type { AlertHit } from './AlertToasts';

const KEY = 'ctt_desk_watch_v1', ON = 'ctt_desk_alerts', subs = new Set<() => void>();
const isOn = () => { try { return localStorage.getItem(ON) !== '0'; } catch { return true; } };
export const setDeskAlerts = (on: boolean) => { try { localStorage.setItem(ON, on ? '1' : '0'); } catch { /* storage off */ } subs.forEach(f => f()); };
export const useDeskAlertsOn = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, isOn, () => true);
const inHours = () => { const k = etClock(Date.now()); return isTradingDay(k.date) && k.mins >= 240 && k.mins < closeMinutes(k.date).close; };

export function useDeskAlerts(run: boolean, max = 4) {
  const { data } = useDesk(), on = useDeskAlertsOn(), [hits, setHits] = useState<AlertHit[]>([]);
  const watch = useRef<WatchState | null>(null), seen = useRef(new Map<string, number>()), last = useRef(new Map<string, number>()), live = useRef(on);
  useEffect(() => { live.current = on; }, [on]);
  const load = () => {
    if (watch.current) return watch.current;
    try { const s = JSON.parse(localStorage.getItem(KEY) || 'null') as WatchState | null; if (s?.names && Array.isArray(s.fired)) return (watch.current = s); } catch { /* starts empty */ }
    return (watch.current = emptyWatch(''));
  };
  const keep = useCallback((s: WatchState, events: DeskEvent[]) => {
    if (s !== watch.current) { watch.current = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } }
    if (!live.current) return;   // switched off: still marked as fired, so turning it on does not replay the day
    for (const e of events) { setHits(h => [{ id: e.id, s: e.t, price: 0, dir: e.good ? 'above' as const : 'below' as const, at: last.current.get(e.t) ?? 0, when: Date.now(), note: e.note }, ...h].slice(0, max)); playAlert(e.id); }
  }, [max]);
  const price = useCallback((t: string, p: number) => { last.current.set(t, p); if (!inHours()) return; const s = load(); if (s.date === etClock(Date.now()).date) { const r = onPrice(s, t, p); keep(r.state, r.events); } }, [keep]);

  useEffect(() => {
    if (!run || !data || data.phase === 'shut' || !inHours()) return;
    const r = onList(load(), data, etClock(Date.now()).date);
    keep(r.state, r.events);
  }, [run, data, keep]);
  useEffect(() => (run ? tapTicks((s, t) => { if (watch.current?.names[s]) { seen.current.set(s, Date.now()); price(s, t.p); } }) : undefined), [run, price]);
  useEffect(() => {
    if (!run || !on) return;
    let busy = false;
    return poll(() => {
      const s = load();
      if (busy || !inHours() || s.date !== etClock(Date.now()).date) return;
      const ask = Object.keys(s.names).filter(t => Date.now() - (seen.current.get(t) ?? 0) > 6000);
      if (!ask.length) return;
      busy = true;
      fetch(`/api/admin/chart/list-quotes?s=${ask.sort().join(',')}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
        .then(j => { for (const [t, q] of Object.entries((j?.quotes ?? {}) as Record<string, { p: number }>)) price(t, q.p); }).catch(() => {}).finally(() => { busy = false; });
    }, () => (inHours() ? 5_000 : 60_000));
  }, [run, on, price]);
  // Reversal marks on the open charts (lib/chart/turnWatch), under the same switch.
  useEffect(() => (run ? onTurn(e => {
    if (!live.current || !inHours()) return;
    setHits(h => [{ id: e.id, s: e.s, price: 0, dir: e.up ? 'above' as const : 'below' as const, at: e.price, when: Date.now(), note: e.note, from: `Reversal · ${e.tf}` }, ...h].slice(0, max));
    playAlert(e.id);
  }) : undefined), [run, max]);
  /* The same marks for Favorites whose 5-minute chart is not open: from 10 s after each 5-minute bar closes, five tickers every 20 s
     (15 Webull bar calls a minute at most, of its 60). Regular and pre-market hours; hidden tabs ask nothing. */
  useEffect(() => {
    if (!run || !on) return;
    let bar = -1, left: string[] = [], busy = false;
    return poll(() => {
      const now = Date.now(), b = Math.floor((now - 10_000) / 300_000);
      if (busy || !inHours()) return;
      if (b !== bar) { bar = b; left = turnFavs(); }
      left = left.filter(s => !isCharted(s));
      const ask = left.splice(0, 5);
      if (!ask.length) return;
      busy = true;
      fetch(`/api/admin/chart/turns?s=${ask.join(',')}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
        .then(j => { if (Array.isArray(j?.turns)) noteTurns(j.turns as TurnEvent[]); }).catch(() => {}).finally(() => { busy = false; });
    }, 20_000);
  }, [run, on]);
  const dismiss = useCallback((id: string) => setHits(h => h.filter(x => x.id !== id)), []);
  return { hits, dismiss };
}
