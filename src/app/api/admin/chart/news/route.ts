// app/api/admin/chart/news/route.ts — the CTT chart side panel's News list for one ticker (owner, 1 Dec 2026):
// headlines, press releases and analyst moves (grades, price targets) from FMP, newest first (lib/news/street).
// Admin cookie only. 4 FMP calls (~16 KB) per ticker, fetched when the ticker changes; browser-cached 5 minutes.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { fromGrade, fromTarget, fromRelease, mergeStreet } from '@/lib/news/street';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const get = (path: string, key: string) => fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
  .then(r => (r.ok ? r.json() : [])).then(j => (Array.isArray(j) ? (j as Record<string, unknown>[]) : [])).catch(() => [] as Record<string, unknown>[]);

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const key = process.env.FMP_API_KEY;
  if (!key) return NextResponse.json({ s, items: [] }, { headers: { 'Cache-Control': 'no-store' } });
  const q = encodeURIComponent(s);
  const [news, releases, grades, targets] = await Promise.all([
    get(`news/stock?symbols=${q}&limit=8`, key),
    get(`news/press-releases?symbols=${q}&limit=5`, key),
    get(`grades-news?symbol=${q}&page=0&limit=5`, key),
    get(`price-target-news?symbol=${q}&page=0&limit=5`, key),
  ]);
  const items = mergeStreet([...news.map(r => fromRelease(r, 'news')), ...releases.map(r => fromRelease(r)), ...grades.map(fromGrade), ...targets.map(fromTarget)]).slice(0, 15);
  return NextResponse.json({ s, items }, { headers: { 'Cache-Control': 'private, max-age=300' } });
}
