// app/api/admin/chart/cot/route.ts — CFTC Commitments of Traders for the future behind a ticker, for TapeDeck's COT
// toolbar tab (owner, 4 Dec 2026). Admin cookie only, no KV. GET ?s=QQQ → { s, cot } (lib/chart/cot); cot is null for a
// ticker with no future behind it (single stocks).
//
// Data: FMP `commitment-of-traders-report`, three years of weekly rows for one market (~3 KB a week, ~470 KB a call),
// reduced to a few hundred bytes and kept 6 hours (the report changes once a week, Friday 3:30 pm ET). At most a few
// calls a day per market looked at: well under 1% of the 150 GB plan. Admin only, so flat in users.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { unstable_cache } from 'next/cache';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etDateString } from '@/lib/marketCalendar';
import { cotSymbolFor, readCot, type CotRow } from '@/lib/chart/cot';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z^][A-Z0-9.]{0,9}$/;

const cotOf = (fut: string) => unstable_cache(async () => {
  const to = etDateString(), from = `${Number(to.slice(0, 4)) - 3}${to.slice(4)}`;
  const r = await fetch(`https://financialmodelingprep.com/stable/commitment-of-traders-report?symbol=${fut}&from=${from}&to=${to}&apikey=${process.env.FMP_API_KEY}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`FMP ${r.status}`);
  const rows = await r.json();
  const c = readCot(fut, Array.isArray(rows) ? (rows as CotRow[]).filter(x => x.symbol === fut || x.symbol == null) : []);
  if (!c) throw new Error('no rows');   // not kept: try again next time
  return c;
}, ['chart-cot-v1', fut], { revalidate: 21_600 })();

export async function GET(req: NextRequest) {
  const no = { 'Cache-Control': 'no-store' };
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: no });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: no });
  const fut = cotSymbolFor(s);
  if (!fut) return NextResponse.json({ s, cot: null }, { headers: no });
  if (!process.env.FMP_API_KEY) return NextResponse.json({ error: 'FMP is not set up' }, { status: 503, headers: no });
  try {
    return NextResponse.json({ s, cot: await cotOf(fut) }, { headers: no });
  } catch (e) {
    console.error('CHART_COT', s, String((e as Error)?.message || e).slice(0, 200));
    return NextResponse.json({ error: 'Could not load COT' }, { status: 502, headers: no });
  }
}
