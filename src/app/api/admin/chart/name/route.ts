// app/api/admin/chart/name/route.ts — a ticker's company / fund name for the CTT chart's watermark
// ("SOXL, 5 · Direxion Daily Semiconductor Bull 3X ETF", owner 1 Dec 2026). Admin cookie only.
// FMP profile + shares-float, two small calls per new symbol (~3.4 KB; Polygon reference data until 21 Dec 2026); the
// browser keeps the answer a week. No KV. Also shares outstanding + market cap, for the side panel's MCAP tile, and the
// sector / industry line above the CTT read (a fund says ETF, not FMP's "Financial Services").

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const CRYPTO: Record<string, string> = { BTCUSD: 'Bitcoin / U.S. Dollar', ETHUSD: 'Ethereum / U.S. Dollar', BTC: 'Bitcoin', ETH: 'Ethereum' };

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const week = { 'Cache-Control': 'private, max-age=604800' };
  if (CRYPTO[s]) return NextResponse.json({ s, name: CRYPTO[s] }, { headers: week });
  const fmp = (process.env.FMP_API_KEY || '').trim();
  if (!fmp) return NextResponse.json({ s, name: null }, { headers: { 'Cache-Control': 'no-store' } });
  const get = (path: string) => fetch(`https://financialmodelingprep.com/stable/${path}?symbol=${encodeURIComponent(s.replace(/\./g, '-'))}&apikey=${fmp}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then(x => (x.ok ? x.json() : null)).catch(() => null);
  const [f, fl] = await Promise.all([get('profile'), get('shares-float')]);
  const pr = (Array.isArray(f) ? f[0] : null) as { companyName?: string; marketCap?: number; sector?: string; industry?: string; isEtf?: boolean; isFund?: boolean } | null;
  const name = typeof pr?.companyName === 'string' && pr.companyName ? pr.companyName : null;
  /* Shares outstanding for the side panel's MCAP (owner, 1 Dec 2026): the chart multiplies them by the live
     price; the profile's market cap is the fallback. */
  const shares = Number((Array.isArray(fl) ? fl[0] : null)?.outstandingShares) || null;
  const mcap = Number(pr?.marketCap) || null;
  const word = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);
  const fund = pr?.isEtf || pr?.isFund;
  const sector = fund ? (/leveraged/i.test(pr?.industry ?? '') || /\b[23]X\b/i.test(name ?? '') ? 'Leveraged ETF' : 'ETF') : word(pr?.sector);
  const industry = fund ? null : word(pr?.industry);
  // A miss (unknown or a hiccup) is cached briefly, so a retry comes soon.
  return NextResponse.json({ s, name, shares, mcap, sector, industry }, { headers: name && sector ? week : { 'Cache-Control': 'private, max-age=600' } });
}
