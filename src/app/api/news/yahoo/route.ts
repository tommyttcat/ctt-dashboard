// app/api/news/yahoo/route.ts — Yahoo Finance headlines for TapeDeck's News tab (lib/news/yahoo). Owner, 2 Jan 2027.
//
// Cost: 25 small feeds from Yahoo (about 350 KB, free, no key) per edge refresh. CDN-cached 5 minutes, no query params, so the cost is flat
// however many readers; the page asks once per open, no timer. No KV, no FMP. Kept apart from /api/news, so the brief's inputs don't change.
// A feed that fails is skipped; none answering is an error that is never cached.
import { NextResponse } from 'next/server';
import { cacheHeaders, noCacheHeaders } from '@/lib/httpCache';
import { MARKET_FEEDS, YAHOO_NAMES, yahooNews } from '@/lib/news/yahoo';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

export async function GET() {
  const get = async (s: string): Promise<string | null> => {
    try {
      const r = await fetch(`https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(s)}&region=US&lang=en-US`, { cache: 'no-store', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      return r.ok ? await r.text() : null;
    } catch { return null; }
  };
  const want = [...MARKET_FEEDS, ...Object.keys(YAHOO_NAMES)], got = (await Promise.all(want.map(get))).filter((x): x is string => !!x && x.includes('<rss'));
  if (!got.length) return NextResponse.json({ items: [], error: 'Yahoo did not answer' }, { status: 502, headers: noCacheHeaders() });
  return NextResponse.json({ items: yahooNews(got, Date.now()), feeds: got.length, of: want.length }, { headers: cacheHeaders({ sMaxAge: 300, swr: 900 }) });
}
