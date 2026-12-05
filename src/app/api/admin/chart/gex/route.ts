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
    const rows = await webullGet<Record<string, unknown>[]>('/trading/instruments/options/contracts/list', q, 10_000);
    if (!Array.isArray(rows) || !rows.length) break;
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
      const rows = await webullGet<Record<string, unknown>[]>('/market-data/options/snapshots/list', { category: 'US_OPTION', symbols: chunk.map(c => c.symbol).join(',') }, 10_000);
      for (const r of Array.isArray(rows) ? rows : []) {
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
  const pick = pickContracts(all, spot, BAND, CAP);
  const chain = await snapshots(pick);
  const r = computeGex(chain, spot, Date.now());
  console.log(`[chart/gex] ${s} listed ${all.length} priced ${chain.length} calls ${Math.ceil(pick.length / 20)} in ${Date.now() - t0} ms`);
  return { s, ...r, listed: all.length, at: Date.now() };
}, ['chart-gex-v1', s], { revalidate: 900 })();

export async function GET(req: NextRequest) {
  const no = { 'Cache-Control': 'no-store' };
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: no });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: no });
  if (!webullConfigured()) return NextResponse.json({ error: 'Webull is not set up' }, { status: 503, headers: no });
  try {
    return NextResponse.json(await build(s), { headers: no });
  } catch (e) {
    console.error('CHART_GEX', s, String((e as Error)?.message || e).slice(0, 200));
    return NextResponse.json({ error: 'Could not load options' }, { status: 502, headers: no });
  }
}
