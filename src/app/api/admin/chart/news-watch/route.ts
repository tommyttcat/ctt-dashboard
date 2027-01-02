// app/api/admin/chart/news-watch/route.ts — fresh news that could move the stocks the owner watches, for Baxtor to say aloud (lib/voice/herald). Admin cookie only.
//
// GET ?s=NVDA,MU (Favorites and the charted stock, at most 31) → { items: [{ s, title, at }] }: at most one a stock, last hour, and only what lib/indicators/news
// calls a cause; lawsuits, lists and opinion pieces are left out there.
// Cost (2 Jan 2027, measured): one FMP call, 22 KB, every 5 minutes while TapeDeck is in sight 4:00-20:00 ET on trading days. No KV. Flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { pickBestNews } from '@/lib/indicators/news';
import { fmpToRaw } from '@/lib/indicators/newsAlt';

export const dynamic = 'force-dynamic';
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const syms = [...new Set((req.nextUrl.searchParams.get('s') ?? '').split(','))].filter(x => TICKER.test(x)).slice(0, 31), key = (process.env.FMP_API_KEY || '').trim();
  if (!syms.length || !key) return NextResponse.json({ items: [] });
  const r = await fetch(`https://financialmodelingprep.com/stable/news/stock?symbols=${syms.join(',')}&limit=30&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  if (!Array.isArray(j)) return NextResponse.json({ error: 'news could not be read' }, { status: 502 });
  const now = Date.now(), items = syms.flatMap(s => {
    const raw = (j as Record<string, unknown>[]).filter(x => x.symbol === s).map(x => fmpToRaw(x, s)).filter(x => now - Date.parse(x.published_utc ?? '') < 3600_000), best = raw.length ? pickBestNews(raw, s) : null;
    const src = best && raw.find(x => x.title === best.title || x.article_url === best.url);
    return best?.causal && src ? [{ s, title: best.title, at: Date.parse(src.published_utc ?? '') }] : [];
  });
  return NextResponse.json({ items }, { headers: { 'Cache-Control': 'private, max-age=240' } });
}
