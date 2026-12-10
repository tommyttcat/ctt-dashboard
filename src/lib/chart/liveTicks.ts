/* lib/chart/liveTicks.ts — real-time last prices for the stock charts (owner, 1 Dec 2026: "charts need to be
 * real time"). One shared poller for every pane: once a second, 4:00-20:00 ET, while the tab is visible,
 * ONE request (/api/admin/chart/ticks, FMP batch quote) for all the stocks on screen; each pane patches its
 * forming candle from it (ChartPane). The panes' bar reloads (15 s active / 60 s others) keep history and
 * indicators right. Crypto has its own WebSocket and never comes through here.
 *
 * Since 3 Dec 2026 TradeStation's stream (api/admin/chart/stream) is the first source: about three prices a second, timed 1.3 s ahead
 * of FMP. The once-a-second request now asks only for the tickers the stream is not delivering, and for all of them when it is down.
 *
 * Cost: one open function while the tab is in sight (reopened every ~4.5 min); ≤ 1 call a second, ~2-3 KB of FMP each, only for
 * tickers the stream misses (lib/poll pauses hidden tabs). Owner-only, flat in subscribers. No Webull.
 */

import { poll } from '@/lib/poll';
import { isTradingDay } from '@/lib/marketCalendar';

export interface Tick { p: number; t: number }   // price, ms

const subs = new Map<string, Set<(t: Tick) => void>>();
/* Listeners that hear every price the charts already get, asking for nothing (the price alerts, lib/chart/alertWatch). */
const taps = new Set<(s: string, t: Tick) => void>();
const send = (s: string, q: Tick) => { subs.get(s)?.forEach(f => f(q)); taps.forEach(f => f(s, q)); };
/** Hear every live price the chart panes receive; adds no request. Returns the stop. */
export function tapTicks(f: (s: string, t: Tick) => void): () => void { taps.add(f); return () => { taps.delete(f); }; }
let stop: (() => void) | null = null;
let busy = false;

function etMinute(d = new Date()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
  return (+p.hour % 24) * 60 + +p.minute;
}
/** 4:00-20:00 ET on a trading day: regular hours from FMP's quote, pre / post from its after-market trade. */
export const tickSession = (d = new Date()) => { const m = etMinute(d); return m >= 240 && m < 1200 && isTradingDay(d); };

/* ---- TradeStation's stream ---- */
const ALIVE_MS = 12_000, STREAM_MAX = 8;   // it sends a heartbeat every few seconds when a ticker is quiet
const alive = new Map<string, number>(), priced = new Set<string>();   // last word on a ticker; tickers it has priced since opening
let es: EventSource | null = null, esSyms = '', esFails = 0, esRetry = 0, reopen: ReturnType<typeof setTimeout> | null = null;
const covered = (s: string) => priced.has(s) && Date.now() - (alive.get(s) ?? 0) < ALIVE_MS;

function closeStream() { es?.close(); es = null; esSyms = ''; alive.clear(); priced.clear(); }
function syncStream() {
  if (typeof EventSource === 'undefined') return;
  const want = document.hidden || !tickSession() ? '' : [...subs.keys()].slice(0, STREAM_MAX).sort().join(',');
  if (want === esSyms && (!want || es)) return;
  if (want && Date.now() < esRetry) return;
  closeStream();
  if (!want) return;
  esSyms = want;
  const me = new EventSource(`/api/admin/chart/stream?s=${encodeURIComponent(want)}`);
  es = me;
  me.onmessage = e => {
    if (es !== me) return;
    let j: Record<string, Tick>;
    try { j = JSON.parse(e.data as string); } catch { return; }
    esFails = 0;
    const now = Date.now();
    for (const [s, q] of Object.entries(j)) { alive.set(s, now); priced.add(s); send(s, q); }
  };
  me.addEventListener('beat', e => { if (es === me) for (const s of String((e as MessageEvent).data).split(',')) alive.set(s, Date.now()); });
  me.onerror = () => {
    if (es !== me) return;
    esFails++;
    if (me.readyState === EventSource.CLOSED || esFails > 5) { closeStream(); esRetry = Date.now() + 60_000; }   // refused: FMP only for a minute, then try again
  };
}
/** Panes come and go together (a layout, a new ticker): one reopen, not several. */
function streamSoon() { if (reopen) clearTimeout(reopen); reopen = setTimeout(() => { reopen = null; syncStream(); }, 400); }
const onVis = () => streamSoon();

async function pull() {
  syncStream();
  const syms = [...subs.keys()].filter(s => !covered(s)).sort();
  if (!syms.length || busy || !tickSession()) return;
  busy = true;
  try {
    const r = await fetch(`/api/admin/chart/ticks?s=${encodeURIComponent(syms.join(','))}`, { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    for (const [s, q] of Object.entries((j?.quotes ?? {}) as Record<string, Tick>)) if (!covered(s)) send(s, q);   // an FMP answer under way when the stream took over is older
  } catch { /* the next second tries again */ } finally { busy = false; }
}

/** Live last price for a stock; returns the unsubscribe. */
export function subscribeTick(sym: string, f: (t: Tick) => void): () => void {
  let set = subs.get(sym);
  if (!set) { set = new Set(); subs.set(sym, set); }
  set.add(f);
  if (!stop) { stop = poll(pull, () => (tickSession() ? 1000 : 60_000)); document.addEventListener('visibilitychange', onVis); }
  streamSoon();
  return () => {
    set!.delete(f);
    if (!set!.size) subs.delete(sym);
    if (!subs.size && stop) { stop(); stop = null; document.removeEventListener('visibilitychange', onVis); if (reopen) clearTimeout(reopen); reopen = null; closeStream(); }
    else streamSoon();
  };
}
