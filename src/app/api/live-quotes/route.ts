// app/api/live-quotes/route.ts — real-time price and day change for the
// Setups Summary names (and the Buy & stop box under it).
//
// The scan rows carry Polygon prices that are 15 minutes delayed and refreshed
// every 15 minutes, so a row can sit 15-30 minutes behind the market. Where a
// stale price changes a decision — WAIT vs HIT against a buy level — the card
// overlays this instead. Webull Level 1 (Nasdaq Basic, real-time; see
// lib/webull), one snapshot call for up to 100 symbols.
//
// COST (fixed 25 Sep 2026, measured before building):
//   - edge-cached 15s per URL: at most 4 Webull calls a minute per distinct
//     symbol list, however many people are looking. Every viewer of the card
//     sends the same sorted list, so that is one list in practice.
//   - zero KV reads or writes. The session check is a JWT signature check.
//   - Webull's snapshot endpoint allows 60 calls/min, shared with /api/macro
//     (about 2.4/min) — so this stays well under it.
//   - the session check is what stops a stranger from burning that shared
//     limit with made-up symbol lists: no session, no Webull call.
// What silently defeats it: a cache-buster on the URL, or an unsorted list
// (each order is its own cache entry). The client sends one sorted,
// de-duplicated list and nothing else.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { webullConfigured, webullSnapshot, dayBase } from '@/lib/webull';
import { getMarketSession } from '@/lib/indicators/marketScorecard';
import { cacheHeaders, noCacheHeaders } from '@/lib/httpCache';

export const dynamic = 'force-dynamic';

const MAX_SYMBOLS = 100;
const SYMBOL = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const EDGE = { sMaxAge: 15, swr: 30 };

/** `vol` is the session's share volume so far (pre-market: the extended session's) — Early Movers' pace. */
/** `ext`: the extended-hours print (owner, 1 Dec 2026 — the chart's watchlists show it): before the
 *  open, the pre-market price vs yesterday's close; after the close (and overnight), the after-hours
 *  price vs today's close. Null in regular hours or without an extended-hours trade. From 8 pm to 4 am ET it is the
 *  overnight price once one has traded (2 Dec 2026: it sat frozen on the 7:59 pm print while TradingView moved on). */
/** `hi` / `lo`: the session's high and low, absent before the open (the watchlists' blue "reversing" Chg%, lib/chart/turning). Same Webull call. */
/** `dayPct`: before the open only, the last regular session's own change (yesterday's close vs the close before it), where `pct` is
 *  already the pre-market move. The watchlists' Chg% shows it so Chg% and Ext% differ (owner, 22 Dec 2026). Same Webull call. */
export type LiveQuote = { price: number; pct: number; prevClose: number; vol: number | null; ext?: { price: number; pct: number } | null; dayPct?: number; hi?: number; lo?: number };
export type LiveQuotesPayload = {
  live: boolean;
  asOf: number;
  session: string;
  quotes: Record<string, LiveQuote>;
  error?: string;
};

/* The last price and day change for names Webull did not answer for (owner, 2 Dec 2026: a failed call left every price blank;
   "these need to show last price at close"). FMP's batch quote: its price is the close once the session is over. Asked only for
   the missing names, so it costs nothing while Webull answers. */
async function backupQuotes(symbols: string[], preMarket: boolean): Promise<Record<string, LiveQuote>> {
  const key = (process.env.FMP_API_KEY || '').trim(), out: Record<string, LiveQuote> = {};
  if (!key || !symbols.length) return out;
  try {
    const r = await fetch(`https://financialmodelingprep.com/stable/batch-quote?symbols=${symbols.join(',')}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    const j = r.ok ? await r.json() : null;
    for (const q of Array.isArray(j) ? j : []) {
      const price = Number(q?.price), prevClose = Number(q?.previousClose);
      if (!(price > 0) || !(prevClose > 0)) continue;
      out[String(q.symbol)] = { price, prevClose, pct: +(((price - prevClose) / prevClose) * 100).toFixed(2), vol: Number(q.volume) > 0 ? Number(q.volume) : null, ext: null,
        ...(!preMarket && Number(q.dayHigh) > 0 && Number(q.dayLow) > 0 ? { hi: Number(q.dayHigh), lo: Number(q.dayLow) } : {}) };
    }
  } catch { /* none */ }
  return out;
}

export async function GET(req: Request) {
  const jar = await cookies();
  const session = await verifySession(jar.get(SESSION_COOKIE)?.value).catch(() => null);
  if (!session) return NextResponse.json({ error: 'sign in' }, { status: 401, headers: noCacheHeaders() });

  const raw = new URL(req.url).searchParams.get('s') || '';
  const symbols = [...new Set(raw.split(',').map((s) => s.trim().toUpperCase()).filter((s) => SYMBOL.test(s)))]
    .sort()
    .slice(0, MAX_SYMBOLS);
  const mkt = getMarketSession();
  const base: LiveQuotesPayload = { live: false, asOf: Date.now(), session: mkt, quotes: {} };
  if (symbols.length === 0) return NextResponse.json(base, { headers: cacheHeaders(EDGE) });
  if (!webullConfigured()) return NextResponse.json({ ...base, error: 'live feed not configured' }, { headers: cacheHeaders(EDGE) });

  const preMarket = mkt === 'Pre-Market';
  try {
    const etHour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour: '2-digit', hour12: false })) % 24;
    const overnight = mkt === 'Closed' && (etHour >= 20 || etHour < 4);   // falls back to after-hours while our Webull key has no night-trading data (lib/webull)
    const snaps = await webullSnapshot(symbols, 'US_STOCK', { extendedHours: mkt !== 'Open', overnight });   // same single call; adds the extended-hours fields
    /* ?raw=1 (signed in): the snapshot fields behind each change, to check the pre-market base. */
    if (new URL(req.url).searchParams.get('raw') === '1') {
      return NextResponse.json({ session: mkt, now: Date.now(), raw: snaps.map(q => ({ s: q.symbol, price: q.price, preClose: q.preClose, open: q.open, extPrice: q.extPrice, lastTradeTime: q.lastTradeTime, extLastTradeTime: q.extLastTradeTime, ovnPrice: q.ovnPrice, ovnChangeRatio: q.ovnChangeRatio, ovnLastTradeTime: q.ovnLastTradeTime, change: q.change, changeRatio: q.changeRatio, base: dayBase(q, preMarket) })) }, { headers: noCacheHeaders() });
    }
    const quotes: Record<string, LiveQuote> = {};
    for (const q of snaps) {
      /* Before the open the regular-session "price" is yesterday's close, so
         the pre-market print is the live number. After the close, today's
         regular close stays the day's price — the card is about the session. */
      /* After the close Webull's `price` IS the after-hours print and today's close sits in `close`
         (checked 1 Dec 2026: NVDA price 156.03 = extended last, close 156.67), so the day uses `close`. */
      const prevClose = dayBase(q, preMarket);
      const regClose = q.close != null && q.close > 0 ? q.close : prevClose > 0 && Number.isFinite(q.change) ? +(prevClose + q.change).toFixed(4) : q.price;
      const price = preMarket ? (q.extPrice || q.price) : mkt === 'Open' ? q.price : regClose;   // yesterday's close before the open (lib/webull dayBase)
      if (!(price > 0) || !(prevClose > 0)) continue;
      const vol = preMarket ? q.extVolume : q.volume;
      const xp = q.extPrice;
      const ovn = overnight && q.ovnPrice && q.ovnChangeRatio != null && (q.ovnLastTradeTime ?? 0) > (q.extLastTradeTime ?? 0);
      const ext = ovn ? { price: q.ovnPrice as number, pct: +((q.ovnChangeRatio as number) * 100).toFixed(2) } : mkt === 'Open' || xp == null || !(xp > 0) ? null
        : preMarket ? { price: xp, pct: +(((xp - prevClose) / prevClose) * 100).toFixed(2) }
        : regClose > 0 ? { price: xp, pct: +(((xp - regClose) / regClose) * 100).toFixed(2) } : null;
      quotes[q.symbol] = { price, prevClose, pct: +(((price - prevClose) / prevClose) * 100).toFixed(2), vol: vol != null && vol > 0 ? vol : null, ext,
        ...(!preMarket && q.high > 0 && q.low > 0 ? { hi: q.high, lo: q.low } : {}),
        ...(preMarket && q.preClose > 0 && ((q.close ?? 0) > 0 || q.change) ? { dayPct: +(((prevClose - q.preClose) / q.preClose) * 100).toFixed(2) } : {}) };
    }
    const live = Object.keys(quotes).length > 0;
    Object.assign(quotes, await backupQuotes(symbols.filter(t => !quotes[t]), preMarket));
    return NextResponse.json({ ...base, live, quotes }, { headers: cacheHeaders(EDGE) });
  } catch (e) {
    const error = String((e as Error)?.message || e).slice(0, 160);
    console.error('LIVE_QUOTES_ERROR', error);
    return NextResponse.json({ ...base, quotes: await backupQuotes(symbols, preMarket), error }, { headers: cacheHeaders(EDGE) });
  }
}
