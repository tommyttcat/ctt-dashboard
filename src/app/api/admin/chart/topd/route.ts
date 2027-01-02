// app/api/admin/chart/topd/route.ts — the numbers behind TopD on the Trading Desk (lib/topd). Admin cookie only.
//
// Cost (2 Jan 2027, measured): four FMP reads a name, 1.3 MB for all 20, kept 12 hours in the server's fetch cache, so about 80 MB of the
// 150 GB a month however often the page is opened. No KV. Live prices come from /api/live-quotes, in the page.
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etDateString } from '@/lib/marketCalendar';
import { TOPD, topRow, type Bar, type Est, type TopRow } from '@/lib/topd';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const key = (process.env.FMP_API_KEY || '').trim(), today = etDateString();
  const get = async <T,>(path: string): Promise<T[]> => {
    try {
      const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${key}`, { next: { revalidate: 43_200 }, signal: AbortSignal.timeout(15_000) });
      const j = r.ok ? await r.json() : []; return Array.isArray(j) ? j : [];
    } catch { return []; }
  };
  const from = `${+today.slice(0, 4) - 2}-12-20`, rows: TopRow[] = [];
  for (let i = 0; i < TOPD.length; i += 5) rows.push(...await Promise.all(TOPD.slice(i, i + 5).map(async n => {
    const [est, km, prof, bars] = await Promise.all([
      get<Est>(`analyst-estimates?symbol=${n.t}&period=annual&limit=10`), get<{ enterpriseValueTTM?: number; evToFreeCashFlowTTM?: number }>(`key-metrics-ttm?symbol=${n.t}`),
      get<{ beta?: number }>(`profile?symbol=${n.t}`), get<Bar>(`historical-price-eod/full?symbol=${n.t}&from=${from}`),
    ]);
    return topRow(n, today, { est, ev: km[0]?.enterpriseValueTTM ?? null, evFcf: km[0]?.evToFreeCashFlowTTM ?? null, beta: prof[0]?.beta ?? null, bars });
  })));
  const got = rows.some(r => r.price != null);
  return NextResponse.json(got ? { rows } : { error: 'no data' }, { status: got ? 200 : 502, headers: { 'Cache-Control': got ? 'private, max-age=600' : 'no-store' } });
}
