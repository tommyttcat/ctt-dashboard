// app/api/admin/chart/fundamentals/route.ts — growth, margins, value and price targets for one stock, for Baxtor (lib/fundamentals). Admin cookie only.
//
// Cost (2 Jan 2027, measured): three small FMP reads, about 5 KB a stock, only when Baxtor is asked, kept 6 hours in the server's fetch cache. No KV, no timer.
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etDateString } from '@/lib/marketCalendar';
import { fundamentals, type EarnRow } from '@/lib/fundamentals';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase(), key = (process.env.FMP_API_KEY || '').trim();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const get = async <T,>(path: string): Promise<T[]> => {
    try {
      const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${key}`, { next: { revalidate: 21_600 }, signal: AbortSignal.timeout(10_000) });
      const j = r.ok ? await r.json() : []; return Array.isArray(j) ? j : [];
    } catch { return []; }
  };
  const [earn, ratio, target] = await Promise.all([get<EarnRow>(`earnings?symbol=${s}&limit=10`), get<Record<string, unknown>>(`ratios-ttm?symbol=${s}`), get<Record<string, unknown>>(`price-target-consensus?symbol=${s}`)]);
  const got = earn.length || ratio.length;
  return NextResponse.json(got ? fundamentals(s, earn, ratio[0] ?? {}, target[0] ?? {}, etDateString()) : { error: 'no data' }, { status: got ? 200 : 404, headers: { 'Cache-Control': got ? 'private, max-age=3600' : 'no-store' } });
}
