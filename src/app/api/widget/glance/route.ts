// app/api/widget/glance/route.ts — the owner's iPhone home-screen widget (16 Dec 2026): QQQ, SOXL and BTC price and
// day change (BTC: last 24 h), plus the Ripster Breadth score. Market data only: no account, position or order data, ever (the widget
// cannot hold a key, so this route is public).
//
// COST (measured 16 Dec 2026 before building):
//   - a FIXED symbol list, no query input: a stranger cannot widen the Webull call or make a new cache entry per URL.
//   - edge-cached 60 s (+240 s stale-while-revalidate): at most ~1 origin run a minute per region however many phones
//     or tabs read it — flat in users. The widget itself refreshes every 5-15 min.
//   - per origin run: 1 Webull snapshot call (2 symbols; that endpoint allows 60/min, shared with /api/macro ≈2.4/min and
//     /api/live-quotes ≤4/min), 1 GET of Coinbase's public BTC-USD stats (no key, 194 B) and 1 KV GET of
//     ripster_breadth_v1 (336 B) + widget_market_v1 (~1.5 KB, one MGET). It does NOT read quotes_live_v1 (437 KB).
// What silently defeats it: a cache-buster on the URL (the widget sends none), or no-store headers.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { webullConfigured, webullSnapshot, dayBase } from '@/lib/webull';
import { getMarketSession } from '@/lib/indicators/marketScorecard';
import { cacheHeaders } from '@/lib/httpCache';
import { RIPSTER_KEY, type Ripster } from '@/lib/breadth/ripster';
import { WIDGET_MARKET_KEY } from '@/lib/widgetMarket';

export const dynamic = 'force-dynamic';

const SYMBOLS = ['QQQ', 'SOXL'];
const EDGE = { sMaxAge: 60, swr: 240 };

export async function GET() {
  const session = getMarketSession();
  const preMarket = session === 'Pre-Market';
  const quotes: Record<string, { price: number; pct: number }> = {};
  let error: string | undefined;
  if (webullConfigured()) {
    try {
      for (const q of await webullSnapshot(SYMBOLS, 'US_STOCK', { extendedHours: session !== 'Open' })) {
        const prev = dayBase(q, preMarket);
        const regClose = q.close != null && q.close > 0 ? q.close : prev > 0 && Number.isFinite(q.change) ? +(prev + q.change).toFixed(4) : q.price;
        const price = preMarket ? (q.extPrice || q.price) : session === 'Open' ? q.price : regClose;
        if (price > 0 && prev > 0) quotes[q.symbol] = { price, pct: +(((price - prev) / prev) * 100).toFixed(2) };
      }
    } catch (e) { error = String((e as Error)?.message || e).slice(0, 120); }
  } else error = 'live feed not configured';
  // BTC trades around the clock: % is against the price 24 h ago (Coinbase's "open").
  try {
    const res = await fetch('https://api.exchange.coinbase.com/products/BTC-USD/stats', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const j = (await res.json()) as { open?: string; last?: string };
      const last = Number(j.last), open = Number(j.open);
      if (last > 0 && open > 0) quotes.BTC = { price: +last.toFixed(2), pct: +(((last - open) / open) * 100).toFixed(2) };
    }
  } catch { /* BTC stays blank; the rest still answers */ }
  /* One KV call for both: the Ripster summary and the Market card the open TapeDeck saved (api/widget/market). */
  const [r, market] = await kv.mget<[Ripster | null, Record<string, unknown> | null]>(RIPSTER_KEY, WIDGET_MARKET_KEY).catch(() => [null, null] as [null, null]);
  const ripster = r ? { score: r.score, above: r.n ? +((r.both[0] / r.n) * 100).toFixed(1) : null, below: r.n ? +((r.both[1] / r.n) * 100).toFixed(1) : null, n: r.n, universe: r.universe, at: r.at, date: r.date } : null;
  return NextResponse.json({ asOf: Date.now(), session, quotes, ripster, market, ...(error ? { error } : {}) }, { headers: cacheHeaders(EDGE) });
}
