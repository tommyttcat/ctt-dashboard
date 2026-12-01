// app/api/admin/chart/avgvol/route.ts — each ticker's usual volume: the average of its last 20 finished
// sessions, from Polygon daily bars (owner, 1 Dec 2026: RVOL was blank on Top Catalysts rows no scan carries).
// The watchlists divide the live volume by it, paced to the time of day (lib/scans/checklist paceOf).
// Admin cookie only; no KV. One Polygon read per ticker, browser-cached 6 h (the average moves once a day).

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const SESSIONS = 20;
const CONCURRENCY = 20;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const key = (process.env.POLYGON_API_KEY || '').trim();
  const syms = [...new Set((req.nextUrl.searchParams.get('s') || '').toUpperCase().split(',').map(x => x.trim()).filter(x => TICKER.test(x)))].slice(0, 100);
  if (!key || !syms.length) return NextResponse.json({ avg: {} }, { headers: { 'Cache-Control': 'no-store' } });

  // Through yesterday (ET): today's partial bar would drag the average down.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const to = new Date(Date.parse(today + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const from = new Date(Date.parse(to + 'T12:00:00Z') - 45 * 86_400_000).toISOString().slice(0, 10);
  const avg: Record<string, number> = {};
  const one = async (t: string) => {
    try {
      const r = await fetch(`https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(t)}/range/1/day/${from}/${to}?adjusted=true&sort=asc&limit=60&apiKey=${key}`,
        { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!r.ok) return;
      const j = await r.json();
      const vols: number[] = (Array.isArray(j?.results) ? j.results : []).map((b: { v?: number }) => b.v ?? 0).slice(-SESSIONS);
      if (vols.length < 10) return;
      const a = vols.reduce((x, y) => x + y, 0) / vols.length;
      if (a > 0) avg[t] = Math.round(a);
    } catch { /* leave it out */ }
  };
  for (let i = 0; i < syms.length; i += CONCURRENCY) await Promise.all(syms.slice(i, i + CONCURRENCY).map(one));
  return NextResponse.json({ avg }, { headers: { 'Cache-Control': 'private, max-age=21600' } });
}
