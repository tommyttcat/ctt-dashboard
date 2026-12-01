/* lib/chart/liveTicks.ts — real-time last prices for the stock charts (owner, 1 Dec 2026: "charts need to be
 * real time"). One shared poller for every pane: once a second, 4:00-20:00 ET, while the tab is visible,
 * ONE request (/api/admin/chart/ticks, FMP batch quote) for all the stocks on screen; each pane patches its
 * forming candle from it (ChartPane). The panes' bar reloads (15 s active / 60 s others) keep history and
 * indicators right. Crypto has its own WebSocket and never comes through here.
 *
 * Cost: ≤ 1 function call a second while the chart is open in regular hours (lib/poll pauses hidden tabs),
 * ~2-3 KB of FMP a call — owner-only, flat in subscribers. No KV, no Webull.
 */

import { poll } from '@/lib/poll';
import { isTradingDay } from '@/lib/marketCalendar';

export interface Tick { p: number; t: number }   // price, ms

const subs = new Map<string, Set<(t: Tick) => void>>();
let stop: (() => void) | null = null;
let busy = false;

function etMinute(d = new Date()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
  return (+p.hour % 24) * 60 + +p.minute;
}
/** 4:00-20:00 ET on a trading day: regular hours from FMP's quote, pre / post from its after-market trade. */
export const tickSession = (d = new Date()) => { const m = etMinute(d); return m >= 240 && m < 1200 && isTradingDay(d); };

async function pull() {
  const syms = [...subs.keys()].sort();
  if (!syms.length || busy || !tickSession()) return;
  busy = true;
  try {
    const r = await fetch(`/api/admin/chart/ticks?s=${encodeURIComponent(syms.join(','))}`, { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    for (const [s, q] of Object.entries((j?.quotes ?? {}) as Record<string, Tick>)) subs.get(s)?.forEach(f => f(q));
  } catch { /* the next second tries again */ } finally { busy = false; }
}

/** Live last price for a stock; returns the unsubscribe. */
export function subscribeTick(sym: string, f: (t: Tick) => void): () => void {
  let set = subs.get(sym);
  if (!set) { set = new Set(); subs.set(sym, set); }
  set.add(f);
  if (!stop) stop = poll(pull, () => (tickSession() ? 1000 : 60_000));
  return () => {
    set!.delete(f);
    if (!set!.size) subs.delete(sym);
    if (!subs.size && stop) { stop(); stop = null; }
  };
}
