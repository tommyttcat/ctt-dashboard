// app/api/news/crypto/route.ts — crypto headlines for TapeDeck's News tab (lib/news/crypto). Owner, 3 Dec 2026.
//
// Cost: ONE FMP call (80 rows, about 50 KB) per edge refresh. Public, CDN-cached 2 minutes, no query params, so at most
// ~1.5 MB an hour of FMP however many readers; the page asks once per open, no timer. No KV. Separate from /api/news (the
// brief's wire), so the brief's inputs don't change.

import { NextResponse } from 'next/server';
import { cacheHeaders, noCacheHeaders } from '@/lib/httpCache';
import { COINS, cryptoNews } from '@/lib/news/crypto';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

export async function GET() {
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) return NextResponse.json({ items: [], error: 'no data key' }, { headers: noCacheHeaders() });
  try {
    const r = await fetch(`https://financialmodelingprep.com/stable/news/crypto?symbols=${COINS.map(c => `${c}USD`).join(',')}&limit=80&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    const body = r.ok ? await r.text() : '';
    const rows = body ? JSON.parse(body) : null;
    if (!Array.isArray(rows)) return NextResponse.json({ items: [], error: `feed ${r.status}` }, { headers: noCacheHeaders() });
    return NextResponse.json({ items: cryptoNews(rows), rows: rows.length, bytes: body.length }, { headers: cacheHeaders({ sMaxAge: 120, swr: 600 }) });
  } catch {
    return NextResponse.json({ items: [], error: 'feed did not answer' }, { headers: noCacheHeaders() });
  }
}
