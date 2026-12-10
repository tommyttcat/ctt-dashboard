// app/api/admin/chart/float/route.ts — a stock's float and short interest for the TapeDeck FLOAT tile (owner, 10 Dec 2026:
// "can we add float and color code based on chances of squeeze?"). Admin cookie only.
//
// FMP shares-float (the free float from filings; shares outstanding when FMP has no float) and Polygon's short interest
// (FINRA, published twice a month: short shares, days to cover, as of a settlement date). Two calls per new ticker; the browser
// keeps the answer a day. No KV. Owner only, so flat in users.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const fmp = (process.env.FMP_API_KEY || '').trim(), poly = process.env.POLYGON_API_KEY || '';
  const [f, p] = await Promise.all([
    fmp ? fetch(`https://financialmodelingprep.com/stable/shares-float?symbol=${encodeURIComponent(s)}&apikey=${fmp}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then(r => (r.ok ? r.json() : null)).catch(() => null) : null,
    poly ? fetch(`https://api.polygon.io/stocks/v1/short-interest?ticker=${encodeURIComponent(s)}&sort=settlement_date.desc&limit=1&apiKey=${poly}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then(r => (r.ok ? r.json() : null)).catch(() => null) : null,
  ]);
  const fr = (Array.isArray(f) ? f[0] : null) as { floatShares?: unknown; outstandingShares?: unknown } | null;
  const floatShares = num(fr?.floatShares), out = num(fr?.outstandingShares);
  const si = (p?.results?.[0] ?? null) as { short_interest?: unknown; days_to_cover?: unknown; avg_daily_volume?: unknown; settlement_date?: unknown } | null;
  const shortShares = num(si?.short_interest), avgVol = num(si?.avg_daily_volume);
  const body = {
    s,
    float: floatShares ?? out,
    floatIsOutstanding: floatShares == null && out != null,
    shortShares,
    daysToCover: num(si?.days_to_cover) ?? (shortShares && avgVol ? shortShares / avgVol : null),
    shortDate: typeof si?.settlement_date === 'string' ? si.settlement_date : null,
  };
  // A miss (no float yet, a hiccup) is kept briefly so a retry comes soon.
  return NextResponse.json(body, { headers: { 'Cache-Control': `private, max-age=${body.float ? 86400 : 600}` } });
}
