// app/api/admin/chart/gex/route.ts — dealer gamma exposure for one ticker, for TapeDeck's GEX toolbar tab (owner, 4 Dec
// 2026). Admin cookie only, no KV. GET ?s=SPY → { s, spot, net, flip, callWall, putWall, through, n, src, at } (lib/chart/gex).
//
// Data (owner, 4 Dec: "Try Polygon options"): Polygon's option-chain snapshot first. It carries gamma, implied
// volatility and open interest for 250 contracts a page, so one build is the spot (2 Webull stock snapshot calls) plus
// 1-16 Polygon pages (strikes ±7%, next 45 days), up to 4,000 contracts. If the Polygon plan has no options, Webull is
// tried instead (contract list + 20-per-call option snapshots, capped at 600 contracts); on 4 Dec the site's Webull key
// had no option quotes either (403 MARKET_DATA_NOT_SUBSCRIBED). A build is kept 15 minutes; a failed one is not kept.
// Admin only, so flat in users. Greeks are 15 min late on both; open interest is last night's.
//
// Weak spot on the Webull path: SPY/QQQ have far more contracts than 600, so only the nearest expirations count
// (`through` says to when).

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { unstable_cache } from 'next/cache';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { webullConfigured, webullGet, webullSnapshot } from '@/lib/webull';
import { etDateString } from '@/lib/marketCalendar';
import { computeGex, pickContracts, type GexContract } from '@/lib/chart/gex';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TICKER = /^[A-Z][A-Z0-9.]{0,9}$/;
const BAND = 0.07, DAYS = 45, CAP = 600, CONC = 6, POLY_PAGES = 16, POLY_CAP = 4000;

// Webull answers with a bare list on some endpoints and a wrapped one on others.
const rowsOf = (raw: unknown): Record<string, unknown>[] | null => {
  if (Array.isArray(raw)) return raw;
  const o = raw as Record<string, unknown> | null;
  for (const k of ['data', 'list', 'items', 'contracts', 'result']) if (o && Array.isArray(o[k])) return o[k] as Record<string, unknown>[];
  return null;
};

class Empty extends Error {}   // nothing listed: answered, but not kept, so a hiccup is never held for 15 minutes

type Listed = { symbol: string; strike: number; exp: string; call: boolean };

async function spotOf(s: string): Promise<number> {
  const got = await Promise.allSettled([webullSnapshot([s], 'US_STOCK'), webullSnapshot([s], 'US_ETF')]);
  for (const g of got) if (g.status === 'fulfilled') { const p = g.value.find(r => r.symbol === s)?.price; if (p && p > 0) return p; }
  throw new Error('no price');
}

async function listed(s: string, spot: number, today: string): Promise<Listed[]> {
  const end = endOf(today);
  const out: Listed[] = [];
  let last = '';
  for (let page = 0; page < 5; page++) {
    const q: Record<string, string> = {
      category: 'US_OPTION', underlying_symbols: s, status: 'LISTING', start_date: today, end_date: end,
      strike_price_gte: (spot * (1 - BAND)).toFixed(2), strike_price_lte: (spot * (1 + BAND)).toFixed(2), page_size: '1000',
    };
    if (last) q.last_instrument_id = last;
    const raw = await webullGet<unknown>('/trading/instruments/options/contracts/list', q, 10_000);
    const rows = rowsOf(raw);
    if (!rows) { console.error('[chart/gex] contract list shape', JSON.stringify(raw).slice(0, 300)); break; }
    if (!rows.length) break;
    for (const r of rows) {
      const exp = String(r.expiration_date ?? ''), strike = Number(r.strike_price);
      if (!exp || !(strike > 0) || String(r.underlying_symbol ?? s) !== s) continue;
      if (exp === today && r.tradable_status === 'NT') continue;   // expired today and no longer trades
      out.push({ symbol: String(r.symbol), strike, exp, call: String(r.option_type).toUpperCase() === 'CALL' });
    }
    if (rows.length < 1000) break;
    last = String(rows[rows.length - 1].instrument_id ?? '');
    if (!last) break;
  }
  return out;
}

async function snapshots(list: Listed[]): Promise<GexContract[]> {
  const chunks: Listed[][] = [];
  for (let i = 0; i < list.length; i += 20) chunks.push(list.slice(i, i + 20));
  const by = new Map(list.map(c => [c.symbol, c]));
  const out: GexContract[] = [];
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++];
      const raw = await webullGet<unknown>('/market-data/options/snapshots/list', { category: 'US_OPTION', symbols: chunk.map(c => c.symbol).join(',') }, 10_000);
      const rows = rowsOf(raw);
      if (!rows) console.error('[chart/gex] snapshot shape', JSON.stringify(raw).slice(0, 300));
      for (const r of rows ?? []) {
        const c = by.get(String(r.symbol));
        if (!c) continue;
        out.push({ strike: c.strike, call: c.call, exp: c.exp, oi: Number(r.open_interest) || 0, gamma: Number(r.gamma) || 0, iv: Number(r.imp_vol) || 0 });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONC, chunks.length) }, worker));
  return out;
}

type PolyRow = { details?: { ticker?: string; expiration_date?: string; strike_price?: number; contract_type?: string }; open_interest?: number; implied_volatility?: number; greeks?: { gamma?: number } };
class NoAccess extends Error {}   // the plan does not include options

const endOf = (today: string) => new Date(Date.parse(`${today}T12:00:00Z`) + DAYS * 86_400_000).toISOString().slice(0, 10);

async function polygonChain(s: string, spot: number, today: string): Promise<(GexContract & { symbol: string })[]> {
  const key = process.env.POLYGON_API_KEY;
  if (!key) throw new NoAccess('no Polygon key');
  const q = new URLSearchParams({
    'strike_price.gte': (spot * (1 - BAND)).toFixed(2), 'strike_price.lte': (spot * (1 + BAND)).toFixed(2),
    'expiration_date.gte': today, 'expiration_date.lte': endOf(today), limit: '250',
  });
  let url: string | null = `https://api.polygon.io/v3/snapshot/options/${encodeURIComponent(s)}?${q}`;
  const out: (GexContract & { symbol: string })[] = [];
  for (let page = 0; url && page < POLY_PAGES; page++) {
    const r: Response = await fetch(`${url}${url.includes('?') ? '&' : '?'}apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
    const text = await r.text();
    if (r.status === 401 || r.status === 403 || /NOT_AUTHORIZED/.test(text.slice(0, 300))) { console.error('[chart/gex] polygon', r.status, text.slice(0, 200)); throw new NoAccess(text.slice(0, 120)); }
    if (!r.ok) throw new Error(`Polygon ${r.status} ${text.slice(0, 120)}`);
    const j = JSON.parse(text) as { results?: PolyRow[]; next_url?: string };
    for (const x of j.results ?? []) {
      const d = x.details ?? {}, exp = String(d.expiration_date ?? ''), strike = Number(d.strike_price);
      if (!exp || !(strike > 0)) continue;
      out.push({ symbol: String(d.ticker ?? ''), strike, exp, call: String(d.contract_type).toLowerCase() === 'call',
        oi: Number(x.open_interest) || 0, gamma: Number(x.greeks?.gamma) || 0, iv: Number(x.implied_volatility) || 0 });
    }
    url = j.next_url ?? null;
  }
  return out;
}

const build = (s: string) => unstable_cache(async () => {
  const t0 = Date.now(), today = etDateString();
  const spot = await spotOf(s);
  try {
    const all = await polygonChain(s, spot, today);
    if (!all.length) throw new Empty(String(spot));
    const r = computeGex(pickContracts(all, spot, BAND, POLY_CAP), spot, Date.now());
    console.log(`[chart/gex] ${s} polygon ${all.length} contracts, counted ${r.n} in ${Date.now() - t0} ms`);
    return { s, ...r, listed: all.length, src: 'polygon', at: Date.now() };
  } catch (e) {
    if (!(e instanceof NoAccess)) throw e;
  }
  const all = await listed(s, spot, today);
  if (!all.length) throw new Empty(String(spot));
  const pick = pickContracts(all, spot, BAND, CAP);
  const chain = await snapshots(pick);
  const r = computeGex(chain, spot, Date.now());
  console.log(`[chart/gex] ${s} webull listed ${all.length} priced ${chain.length} calls ${Math.ceil(pick.length / 20)} in ${Date.now() - t0} ms`);
  return { s, ...r, listed: all.length, src: 'webull', at: Date.now() };
}, ['chart-gex-v3', s], { revalidate: 900 })();

export async function GET(req: NextRequest) {
  const no = { 'Cache-Control': 'no-store' };
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: no });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: no });
  // Crypto (BTCUSD, ETHUSD) has no listed options here: answer "none" without spending a call.
  if (/USD$/.test(s)) return NextResponse.json({ s, spot: 0, net: 0, flip: null, callWall: null, putWall: null, through: null, n: 0, listed: 0, at: Date.now() }, { headers: no });
  if (!webullConfigured()) return NextResponse.json({ error: 'Webull is not set up' }, { status: 503, headers: no });
  try {
    return NextResponse.json(await build(s), { headers: no });
  } catch (e) {
    if (e instanceof Empty || (e as Error)?.constructor?.name === 'Empty') return NextResponse.json({ s, spot: Number((e as Error).message) || 0, net: 0, flip: null, callWall: null, putWall: null, through: null, n: 0, listed: 0, at: Date.now() }, { headers: no });
    const msg = String((e as Error)?.message || e);
    // 4 Dec 2026: the site's Webull key lists option contracts but is not subscribed to option quotes (403
    // MARKET_DATA_NOT_SUBSCRIBED, "please subscribe to US_OPTION"). Say so on the tab instead of a bare failure.
    if (/MARKET_DATA_NOT_SUBSCRIBED/.test(msg)) return NextResponse.json({ error: 'No option data: Polygon plan and Webull key both lack options' }, { status: 503, headers: no });
    console.error('CHART_GEX', s, msg.slice(0, 200));
    return NextResponse.json({ error: 'Could not load options' }, { status: 502, headers: no });
  }
}
