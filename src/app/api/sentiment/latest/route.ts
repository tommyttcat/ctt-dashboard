// app/api/sentiment/latest/route.ts — the Social Sentiment card's data.
// One KV read per CDN miss (60s), so flat in users. Sector, market cap and average volume (the News rows, 2 Jan 2027) come from the
// FMP profile, ~1.8 KB a name, kept a day per name in the data cache: no KV, and a name without an answer just shows a dash.

import { NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import { kv } from '@vercel/kv';
import { CACHE, cacheHeaders, noCacheHeaders } from '@/lib/httpCache';
import { SENTIMENT_KEY, type SentimentLive } from '@/lib/sentiment';

export const dynamic = 'force-dynamic';

type Facts = { sector: string | null; cap: number | null; avgVol: number | null };
/* Throws on a miss, so a hiccup is never kept for the day. */
const factsOf = (t: string) => unstable_cache(async (): Promise<Facts> => {
  const r = await fetch(`https://financialmodelingprep.com/stable/profile?symbol=${encodeURIComponent(t)}&apikey=${(process.env.FMP_API_KEY || '').trim()}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  const p = r.ok ? (await r.json())?.[0] : null;
  if (!p) throw new Error(`no profile for ${t}`);
  return { sector: p.isEtf || p.isFund ? 'ETF' : p.sector || null, cap: Number(p.marketCap) || null, avgVol: Number(p.averageVolume) || null };
}, ['sentiment-facts-v1', t], { revalidate: 86_400 })().catch((): Facts => ({ sector: null, cap: null, avgVol: null }));

export async function GET() {
  try {
    const live = await kv.get<SentimentLive>(SENTIMENT_KEY);
    if (live?.rows) live.rows = await Promise.all(live.rows.map(async r => ({ ...r, ...(await factsOf(r.t)) })));
    return NextResponse.json({ success: true, live: live ?? null }, { headers: cacheHeaders(CACHE.SCAN) });
  } catch (e) {
    console.error('SENTIMENT_LATEST_ERROR', e);
    return NextResponse.json({ success: false, live: null }, { status: 500, headers: noCacheHeaders() });
  }
}
