// app/api/admin/chart/gex/route.ts — dealer gamma exposure for one ticker, for TapeDeck's GEX toolbar tab (owner, 4 Dec
// 2026). Admin cookie only, no KV. GET ?s=SPY → { s, spot, net, flip, callWall, putWall, through, n, at } (lib/chart/gex).
//
// Data: Webull options (15-min delayed greeks; open interest is last night's). Per build: the spot (2 stock snapshot
// calls, one per category), 1-5 contract-list pages (strikes ±7%, next 45 days), then up to 30 option-snapshot calls of
// 20 contracts (cap 600 contracts, nearest expirations first). The option-snapshot endpoint allows 60 calls a minute and
// nothing else here uses it. A build is kept 15 minutes; a failed one is not kept. Admin only, so flat in users.
//
// Weak spot: SPY/QQQ have far more contracts than 600, so they count only the nearest expirations (`through` says to when).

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
const BAND = 0.07, DAYS = 45, CAP = 600, CONC = 6;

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
  const end = new Date(Date.parse(`${today}T12:00:00Z`) + DAYS * 86_400_000).toISOString().slice(0, 10);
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

const build = (s: string) => unstable_cache(async () => {
  const t0 = Date.now(), today = etDateString();
  const spot = await spotOf(s);
  const all = await listed(s, spot, today);
  if (!all.length) throw new Empty(String(spot));
  const pick = pickContracts(all, spot, BAND, CAP);
  const chain = await snapshots(pick);
  const r = computeGex(chain, spot, Date.now());
  console.log(`[chart/gex] ${s} listed ${all.length} priced ${chain.length} calls ${Math.ceil(pick.length / 20)} in ${Date.now() - t0} ms`);
  return { s, ...r, listed: all.length, at: Date.now() };
}, ['chart-gex-v2', s], { revalidate: 900 })();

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
    if (/MARKET_DATA_NOT_SUBSCRIBED/.test(msg)) return NextResponse.json({ error: 'Needs Webull option quotes (not on the site key yet)' }, { status: 503, headers: no });
    console.error('CHART_GEX', s, msg.slice(0, 200));
    return NextResponse.json({ error: 'Could not load options' }, { status: 502, headers: no });
  }
}
