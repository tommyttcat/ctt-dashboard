/* lib/chart/newListings.ts — tickers that just joined a left-column summary card on the CTT chart (owner, 2 Dec 2026).
 * Compares the lists the dashboard cards already publish (lib/cardsBus), so it costs no requests. Watched by CttChart
 * itself, so it keeps working with the left column closed. Shown in the New listings pane, or as pop-ups in the
 * layouts without it. Today's log is kept in this browser.
 *
 * A card's first list only sets the starting point. After that a ticker that wasn't on the card, or left it 15+
 * minutes ago (a reload flicker never counts), is new. A card that sat empty for 2+ minutes was really empty rather
 * than loading, so its first names are new too. Favorites never reach this bus: the owner adds those. */

import { subscribeCards, type CardList } from '@/lib/cardsBus';

export type Listing = { id: string; label: string; tickers: string[]; at: number };
export type ListingQuote = { pct: number };
type State = { log: Listing[]; fresh: string[]; quotes: Record<string, ListingQuote>; panes: number };

const KEY = 'ctt_chart_listings_v1', FRESH_MS = 20_000, GONE_MS = 15 * 60_000, EMPTY_MS = 2 * 60_000, MAX = 60;
const etDate = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));

const EMPTY: State = { log: [], fresh: [], quotes: {}, panes: 0 };
let state: State = EMPTY;
const subs = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; for (const f of subs) f(); };

export const getListings = () => state;
export const getServerListings = () => EMPTY;
export function subscribeListings(f: () => void): () => void { subs.add(f); return () => { subs.delete(f); }; }

const save = (log: Listing[]) => { try { localStorage.setItem(KEY, JSON.stringify({ d: etDate(Date.now()), log })); } catch { /* storage off */ } };
export const dismissListing = (id: string) => set({ fresh: state.fresh.filter(x => x !== id) });
export const clearListings = () => { save([]); set({ log: [], fresh: [] }); };
export const publishListingQuotes = (quotes: Record<string, ListingQuote>) => set({ quotes });
/** The pane calls this while it is on screen; the pop-ups stay away then. */
export function showListingsPane(): () => void { set({ panes: state.panes + 1 }); return () => set({ panes: state.panes - 1 }); }

/** What is new in `lists` against `seen` (card → ticker → when it left, null = on the card now), updating `seen`. */
export function diffListings(lists: Pick<CardList, 'label' | 'tickers'>[], seen: Map<string, Map<string, number | null>>, emptySince: Map<string, number>, now: number): Listing[] {
  const out: Listing[] = [];
  for (const l of lists) {
    let m = seen.get(l.label);
    if (!m) {
      if (!l.tickers.length) { if (!emptySince.has(l.label)) emptySince.set(l.label, now); continue; }
      const since = emptySince.get(l.label);
      m = new Map(since != null && now - since >= EMPTY_MS ? [] : l.tickers.map(t => [t, null] as [string, number | null]));
      seen.set(l.label, m);
    }
    const on = new Set(l.tickers), added: string[] = [];
    for (const t of on) { const gone = m.get(t); if (gone === undefined || (gone !== null && now - gone > GONE_MS)) added.push(t); m.set(t, null); }
    for (const [t, gone] of m) if (!on.has(t) && gone === null) m.set(t, now);
    if (added.length) out.push({ id: `${l.label}·${now}`, label: l.label, tickers: added, at: now });
  }
  return out;
}

/** Starts watching the cards; returns the stop function. */
export function watchListings(): () => void {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v?.d === etDate(Date.now()) && Array.isArray(v.log)) set({ log: v.log });
  } catch { /* none saved */ }
  const seen = new Map<string, Map<string, number | null>>(), emptySince = new Map<string, number>();
  return subscribeCards(ls => {
    const now = Date.now(), added = diffListings(ls, seen, emptySince, now);
    if (!added.length) return;
    const today = etDate(now), log = [...added, ...state.log.filter(x => etDate(x.at) === today)].slice(0, MAX);
    save(log);
    set({ log, fresh: [...added.map(a => a.id), ...state.fresh] });
    for (const a of added) setTimeout(() => dismissListing(a.id), FRESH_MS);
  });
}

/** Sample mode (localhost only). */
export function sampleListings(now: number): void {
  set({
    log: [
      { id: 's1', label: 'Top Movers', tickers: ['MRVL', 'CRDO'], at: now - 60_000 },
      { id: 's2', label: 'Oversold Bounce', tickers: ['TTD'], at: now - 9 * 60_000 },
      { id: 's3', label: 'Liquid Leaders · Gainers', tickers: ['GOOGL', 'WDC', 'SNDK', 'STX'], at: now - 34 * 60_000 },
    ], fresh: ['s1'],
  });
}
