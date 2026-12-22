/* lib/chart/bookFeed.ts — one live order-book feed per ticker, shared by every chart showing it (owner, 22 Dec 2026: "it should show on
 * both charts all the time"). TradeStation refuses too many streams (429 "Stream quota exceeded" that day, after clicking between charts
 * reopened one each time), so: at most MAX tickers, the selected chart's first, then those already open; a feed nobody wants waits a few
 * seconds before it closes, so a redraw or a click back reuses it.
 * A connection sometimes brings only part of the book (22 Dec 2026: 13-26 prices, both sides together, against 42-45; SOXL 3 of 17, SOXS
 * 4 of 17, QQQ 16 of 16). Such a feed is closed and opened again, at most TRIES times, then the ticker rests (owner: "Yes, add it"). */

import type { Book } from './book';
import { tickSession } from './liveTicks';

export const MAX = 4;
/** Fewer prices than this, both sides together, SHALLOW_MS after a connection's first book = shallow. */
export const SHALLOW = 30, SHALLOW_MS = 11_000, TRIES = 2, REST_MS = 15 * 60_000;
const LINGER_MS = 3000, REFUSED_MS = 60_000, BUSY_MS = 15_000;
/** A new book, or null for "still there, nothing new". */
type Sub = { f: (b: Book | null) => void; active: () => boolean };
type Feed = { es: EventSource; fails: number; idleAt: number | null; first: number | null; n: number; judged: boolean };
const subs = new Map<string, Set<Sub>>(), feeds = new Map<string, Feed>(), retryAt = new Map<string, number>(), tries = new Map<string, { n: number; at: number }>();
let timer: ReturnType<typeof setInterval> | null = null;

function shut(sym: string) { feeds.get(sym)?.es.close(); feeds.delete(sym); }

/** Once per connection: enough prices → its tries start over; too few → true = open it again. */
function shallow(sym: string, f: Feed, now: number): boolean {
  if (f.judged || f.first == null || now - f.first < SHALLOW_MS) return false;
  f.judged = true;
  if (f.n >= SHALLOW) { tries.delete(sym); return false; }
  const t = tries.get(sym), used = t && now - t.at < REST_MS ? t.n : 0;
  if (used >= TRIES) return false;
  tries.set(sym, { n: used + 1, at: now });
  return true;
}

function open(sym: string) {
  const es = new EventSource(`/api/admin/broker/depth/stream?s=${encodeURIComponent(sym)}`), me: Feed = { es, fails: 0, idleAt: null, first: null, n: 0, judged: false };
  feeds.set(sym, me);
  const tell = (b: Book | null) => { if (feeds.get(sym) === me) for (const s of [...(subs.get(sym) ?? [])]) s.f(b); };
  es.onopen = () => { me.first = null; me.judged = false; };   // the browser reopened it: a new connection, judged afresh
  es.onmessage = e => { me.fails = 0; let b: Book; try { b = JSON.parse(e.data as string) as Book; } catch { return; } me.first ??= Date.now(); me.n = b.b.length + b.a.length; tell(b); };
  es.addEventListener('beat', () => tell(null));
  es.addEventListener('refused', e => { if (feeds.get(sym) === me) { shut(sym); retryAt.set(sym, (e as MessageEvent).data === 'none' ? Infinity : Date.now() + BUSY_MS); tries.set(sym, { n: TRIES, at: Date.now() }); } });   // not in the data plan: not asked again until a reload
  es.onerror = () => { if (feeds.get(sym) === me && (es.readyState === 2 || ++me.fails > 5)) { shut(sym); retryAt.set(sym, Date.now() + REFUSED_MS); } };   // refused: once a minute
}

function sync() {
  const now = Date.now(), live = !document.hidden && tickSession();
  const rank = (s: string) => ([...subs.get(s)!].some(x => x.active()) ? 0 : feeds.has(s) ? 1 : 2);
  const want = live ? [...subs.keys()].filter(s => retryAt.get(s) !== Infinity).sort((a, b) => rank(a) - rank(b)).slice(0, MAX) : [];
  for (const [s, f] of [...feeds]) {
    if (want.includes(s)) { f.idleAt = null; continue; }
    f.idleAt ??= now;
    if (!live || subs.has(s) || now - f.idleAt >= LINGER_MS) shut(s);
  }
  // One a second at most, so tickers never reopen together.
  for (const s of want) { const f = feeds.get(s); if (f && shallow(s, f, now)) { shut(s); open(s); break; } }
  for (const s of want) {
    if (feeds.has(s) || now < (retryAt.get(s) ?? 0)) continue;
    if (feeds.size >= MAX) { const spare = [...feeds.keys()].find(x => !want.includes(x)); if (!spare) break; shut(spare); }
    open(s);
  }
  if (!subs.size && !feeds.size && timer) { clearInterval(timer); timer = null; document.removeEventListener('visibilitychange', sync); }
}

/** The live book of a ticker; returns the unsubscribe. `active` = this is the selected chart. */
export function subscribeBook(sym: string, f: Sub['f'], active: () => boolean): () => void {
  const me: Sub = { f, active }, set = subs.get(sym) ?? new Set<Sub>();
  subs.set(sym, set.add(me));
  if (!timer) { timer = setInterval(sync, 1000); document.addEventListener('visibilitychange', sync); }
  sync();
  return () => { set.delete(me); if (!set.size && subs.get(sym) === set) subs.delete(sym); };
}
