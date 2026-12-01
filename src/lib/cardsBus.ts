/* lib/cardsBus.ts — the dashboard's summary cards, published as watchlists.
 *
 * 1 Dec 2026: the owner wants each summary card to be a watchlist on the CTT chart. The cards'
 * ticker lists are built inside MarketSummary (and inside the self-contained Liquid Leaders,
 * Oversold Bounce and Social Sentiment cards), so rather than rebuilding that logic the cards
 * publish what they show here and the chart subscribes. Nothing is published unless something
 * subscribes, so the dashboard itself pays nothing for this.
 *
 * CardsHarvestCtx: true inside the chart's hidden copy of the cards — every card renders as if
 * expanded, so a card collapsed on the dashboard still yields its list.
 */

import { createContext } from 'react';

export type Tier = 'green' | 'yellow' | 'red';
/** tiers: each ticker's checklist colour on that card (the row tint the dashboard shows). */
export interface CardList { label: string; tickers: string[]; tiers: Record<string, Tier> }

const lists = new Map<string, string[]>();
const tierMaps = new Map<string, Record<string, Tier>>();
const order: string[] = [];
const subs = new Set<(l: CardList[]) => void>();
let queued = false;

export const CardsHarvestCtx = createContext(false);

export const cardsBusActive = () => subs.size > 0;

/** A card's current tickers. Safe to call during render: it only stores, and notifies later. */
export function publishCard(label: string, tickers: string[], tiers?: Record<string, Tier | null | undefined>): void {
  if (!subs.size) return;
  const clean = Array.from(new Set(tickers.map(t => t.toUpperCase()).filter(t => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(t))));
  const tclean: Record<string, Tier> = {};
  for (const t of clean) { const v = tiers?.[t]; if (v === 'green' || v === 'yellow' || v === 'red') tclean[t] = v; }
  const prev = lists.get(label), prevT = tierMaps.get(label) ?? {};
  if (prev && prev.length === clean.length && prev.every((t, i) => t === clean[i] && prevT[t] === tclean[t])) return;
  if (!lists.has(label)) order.push(label);
  lists.set(label, clean);
  tierMaps.set(label, tclean);
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    const snap = order.map(l => ({ label: l, tickers: lists.get(l) ?? [], tiers: tierMaps.get(l) ?? {} }));
    subs.forEach(f => f(snap));
  });
}

export function subscribeCards(f: (l: CardList[]) => void): () => void {
  subs.add(f);
  f(order.map(l => ({ label: l, tickers: lists.get(l) ?? [], tiers: tierMaps.get(l) ?? {} })));
  return () => { subs.delete(f); if (!subs.size) { lists.clear(); tierMaps.clear(); order.length = 0; } };
}

/* ---- non-ticker cards: Sector Performance / Concentration and Key Events --------------------
   Published as data (not ticker lists) for the chart's Sectors and Today cards. */
const data = new Map<string, unknown>();
const dataSubs = new Map<string, Set<(v: unknown) => void>>();

export function publishData(key: string, value: unknown): void {
  if (data.get(key) === value) return;
  data.set(key, value);   // kept even with no subscriber yet, so a card mounting later gets it at once
  const s = dataSubs.get(key);
  if (s?.size) queueMicrotask(() => s.forEach(f => f(value)));
}

export function subscribeData<T>(key: string, f: (v: T | null) => void): () => void {
  let s = dataSubs.get(key);
  if (!s) { s = new Set(); dataSubs.set(key, s); }
  const fn = f as (v: unknown) => void;
  s.add(fn);
  f((data.get(key) as T) ?? null);
  return () => { s!.delete(fn); };
}
