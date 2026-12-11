/* lib/chart/vpciMarket.ts — VPCI's "Market" profile cells (pinescripts/CTT_VPCI_V12.3.pine), shown on QQQ (owner, 3 Dec 2026).
 *
 * Left: CHG% VTR BTC ETH VIX MKM MKT. Right: CNF TRD MST RHY. BTC / ETH / VIX / MKM and the new highs and lows come from the
 * dashboard scorecard already running on this page (lib/cardsBus): nothing extra is fetched. Pure.
 * MKT is stocks at today's high as a share of today's highs + lows (TradingView's VPCI), arrow vs the bar before; the dashboard's
 * 52-week new highs / lows only when today's count is missing. */

import type { VpciCell } from './vpci';

export const isMarketSym = (s: string) => s.toUpperCase() === 'QQQ';
export const MARKET_LEFT = ['CHG%', 'VTR', 'BTC', 'ETH', 'VIX', 'MKM', 'MKT'] as const;
export const MARKET_RIGHT = ['CNF', 'TRD', 'MST', 'RHY'] as const;
/** Pine's Market Mobile: no CNF, TRD or MST. */
export const MARKET_MOBILE = ['CHG%', 'VTR', 'RHY', 'BTC', 'ETH', 'VIX', 'MKM', 'MKT'];

type Q = { price: number; pct: number };
export interface MarketInputs { quotes: Record<string, Q> | null; mkm: { mkm: number | null; mkmSignal: number; mkmRising: boolean; mkmTone: string | null; bar?: number; mkt?: { v: number; prev: number | null; h: number; l: number } } | null; nh: number | null; nl: number | null }
type Cell = Omit<VpciCell, 'key'> & { key: string };

const price = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toFixed(2));
export const mkmCell = (m: MarketInputs['mkm']): Cell | null => (m?.mkm == null ? null : {
  key: 'MKM', table: 'metrics', text: `${Math.round(m.mkm)} ${m.mkmRising ? '↑' : '↓'}`, tone: m.mkmTone === 'green' ? 'up' : m.mkmTone === 'red' ? 'down' : 'neutral',
  tip: m.bar
    ? `MKM — market momentum: the trend in stocks at today's high vs today's low (EMA 10 − EMA 21, scaled 0-100), from our own count on ${m.bar}-minute bars.\nNow ${Math.round(m.mkm)} vs signal ${m.mkmSignal.toFixed(0)}, ${m.mkmRising ? 'rising' : 'falling'}.\nGreen: above signal and rising · Red: below and falling.`
    : `MKM — market momentum: the trend in new highs vs new lows (McClellan: EMA 10 − EMA 21 of the highs / lows spread), from the dashboard scorecard.\nNow ${Math.round(m.mkm)} vs signal ${m.mkmSignal.toFixed(0)}, ${m.mkmRising ? 'rising' : 'falling'}.\nGreen: above signal and rising · Red: below and falling.\nDaily reading on every timeframe (TradingView's VPCI recomputes it per chart timeframe).`,
});

export function marketCells(cells: VpciCell[], x: MarketInputs): Cell[] {
  const by = new Map<string, Cell>(cells.map(c => [c.key, c]));
  const coin = (k: 'BTC' | 'ETH', name: string): Cell => {
    const q = x.quotes?.[k];
    return { key: k, table: 'metrics', text: q ? price(q.price) : '-', tone: !q ? 'neutral' : q.pct > 0.001 ? 'brightUp' : q.pct < -0.001 ? 'brightDown' : 'neutral', tip: `${name}\n${q ? `${q.pct >= 0 ? '+' : ''}${q.pct.toFixed(2)}% today` : 'No price yet'}` };
  };
  by.set('BTC', coin('BTC', 'Bitcoin (BTC/USD)')); by.set('ETH', coin('ETH', 'Ethereum (ETH/USD)'));
  const v = x.quotes?.VIX;
  by.set('VIX', { key: 'VIX', table: 'metrics', text: v ? `${v.pct < 0 ? '−' : ''}${Math.abs(v.pct).toFixed(2)}%` : '-',
    tone: !v ? 'neutral' : v.pct >= 5 ? 'brightDown' : v.pct > 1 ? 'down' : v.pct <= -5 ? 'brightUp' : v.pct < -1 ? 'up' : 'neutral',
    tip: `VIX, change today${v ? ` (now ${v.price.toFixed(2)})` : ''}\nRising = more fear · Falling = less fear` });
  const m = mkmCell(x.mkm);
  if (m) by.set('MKM', m);
  /* MKT as TradingView's VPCI (owner, 11 Dec 2026: "we need MKT to match TV"): stocks at TODAY's high vs today's low, from our own
     count, arrow vs the bar before. Only when that count is missing does it fall back to the dashboard's 52-week highs / lows. */
  const t = x.mkm?.mkt;
  if (t) {
    const s = t.v, up = t.prev == null ? null : s > t.prev;
    by.set('MKT', { key: 'MKT', table: 'metrics', text: `${Math.round(s)}${up == null ? '' : up ? ' ↑' : ' ↓'}`, tone: s >= 60 ? 'brightUp' : s <= 40 ? 'brightDown' : 'neutral',
      tip: `MKT — stocks at today's high as a share of stocks at today's high or low (as TradingView's VPCI)\n${t.h.toLocaleString()} at the high · ${t.l.toLocaleString()} at the low${t.prev != null ? ` · ${Math.round(t.prev)} the bar before` : ''}\nOur own count on ${x.mkm?.bar ?? 15}-minute bars; may differ from TradingView's by a few points\n60+ risk on · 40 or less risk off` });
  } else {
    const tot = (x.nh ?? 0) + (x.nl ?? 0), score = x.nh == null || x.nl == null || tot <= 0 ? null : (x.nh / tot) * 100;
    by.set('MKT', { key: 'MKT', table: 'metrics', text: score == null ? '-' : String(Math.round(score)), tone: score == null ? 'neutral' : score >= 60 ? 'brightUp' : score <= 40 ? 'brightDown' : 'neutral',
      tip: `MKT — 52-week new highs as a share of new highs and lows (today's count not loaded yet)\n${score == null ? 'No count yet' : `${x.nh} new highs · ${x.nl} new lows`}\n60+ risk on · 40 or less risk off` });
  }
  const take = (keys: readonly string[], table: 'metrics' | 'volume') => keys.flatMap(k => { const c = by.get(k); return c ? [{ ...c, table }] : []; });
  return [...take(MARKET_LEFT, 'metrics'), ...take(MARKET_RIGHT, 'volume')];
}
