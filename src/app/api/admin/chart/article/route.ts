// GET /api/admin/chart/article?s=BE&url=https://… → { title, summary } — an article's headline and
// summary for the Top Catalysts hover (lib/chart/article). Admin only. Fetched when a row is hovered,
// cached by the browser for an hour; one FMP call (+ the page itself when FMP lacks it), no KV.
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { articleSummary } from '@/lib/chart/article';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').toUpperCase(), url = req.nextUrl.searchParams.get('url') || '';
  if (!TICKER.test(s) || !/^https?:\/\/[^\s]{4,500}$/.test(url)) return NextResponse.json({ error: 'request looks wrong' }, { status: 400 });
  const r = await articleSummary(s, url);
  return NextResponse.json(r, { headers: { 'Cache-Control': 'private, max-age=3600' } });
}
