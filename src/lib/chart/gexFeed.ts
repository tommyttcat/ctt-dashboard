/* lib/chart/gexFeed.ts — GEX levels per ticker (owner, 23 Dec 2026). Every chart of a ticker shares one answer; asked again
 * every 5 minutes in the options session, else every 30, only while in sight. One ticker at a time (each reads 5 chains at once of the 10
 * TradeStation allows). The last answers are kept in this browser, so a reload shows them at once, with
 * their time, while a fresh one loads ("30 seconds to load is too slow"). */
import { poll } from '@/lib/poll';
import { isMarketSessionWindow } from '@/lib/marketCalendar';
import { holdWalls, type GexResult, type Walls } from './gex';

export type Gex = Pick<GexResult, 'spot' | 'net' | 'flip' | 'callWall' | 'putWall' | 'through'> & { at: number; turned?: Walls['turned'] };
type Sub = (g: Gex | null) => void;
const subs = new Map<string, Set<Sub>>(), last = new Map<string, Gex | null>(), asked = new Map<string, number>();
const every = () => (isMarketSessionWindow() ? 5 * 60_000 : 30 * 60_000), STALE_MS = 45 * 60_000;
const KEY = 'ctt_gex_v1', KEEP = 12;
const queue: string[] = [];
let running = false, stop: (() => void) | null = null;

function saved(): Record<string, Gex> { try { return JSON.parse(localStorage.getItem(KEY) || '{}') ?? {}; } catch { return {}; } }
function save(s: string, g: Gex) {
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries({ ...saved(), [s]: g }).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP)))); } catch { /* storage off */ }
}

async function load(s: string) {
  if (!subs.has(s) || document.hidden) { asked.delete(s); return; }   // flicked past
  try {
    const r = await fetch(`/api/admin/broker/gex?s=${encodeURIComponent(s)}`, { cache: 'no-store' }), j = r.ok ? await r.json() : null;
    if (j) last.set(s, j.none ? null : holdWalls(last.get(s), j as Gex));
  } catch { /* the next round tries again */ }
  const g = last.get(s);
  if (g && Date.now() - g.at > STALE_MS) last.set(s, null);   // it stopped answering: old lines go
  else if (g) save(s, g);
  for (const f of subs.get(s) ?? []) f(last.get(s) ?? null);
}

function ask(s: string) {
  if (Date.now() - (asked.get(s) ?? 0) < every() - 5000) return;
  asked.set(s, Date.now());
  queue.push(s);
  if (running) return;
  running = true;
  void (async () => { for (let x = queue.shift(); x; x = queue.shift()) await load(x); running = false; })();
}

export function subscribeGex(s: string, f: Sub): () => void {
  if (!subs.has(s)) subs.set(s, new Set());
  subs.get(s)!.add(f);
  if (!last.has(s)) { const g = saved()[s]; if (g?.at && Date.now() - g.at < STALE_MS) last.set(s, g); }
  if (last.has(s)) f(last.get(s)!);
  const wait = setTimeout(() => ask(s), 700);   // a short wait, so flicking through tickers asks for nothing
  stop ??= poll(() => { for (const x of subs.keys()) ask(x); }, 60_000);
  return () => { clearTimeout(wait); subs.get(s)?.delete(f); if (!subs.get(s)?.size) subs.delete(s); if (!subs.size) { stop?.(); stop = null; } };
}
