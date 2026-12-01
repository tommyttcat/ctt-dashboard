// app/api/news/street/route.ts — analyst moves (upgrades / downgrades / price targets) and company press releases,
// market-wide, for the News page (lib/news/street). Owner, 1 Dec 2026: FMP Ultimate's extra news "as a source".
//
// Cost: 3 FMP calls (~100 KB) per edge refresh — public, CDN-cached 5 minutes, so at most ~1 MB an hour of FMP
// however many readers; no KV. Separate from /api/news (the brief's wire) so the brief's inputs don't change.

import { NextResponse } from 'next/server';
import { cacheHeaders, noCacheHeaders } from '@/lib/httpCache';
import { fromGrade, fromTarget, fromRelease, mergeStreet } from '@/lib/news/street';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const get = (path: string, key: string) => fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) })
  .then(r => (r.ok ? r.json() : [])).then(j => (Array.isArray(j) ? (j as Record<string, unknown>[]) : [])).catch(() => [] as Record<string, unknown>[]);

export async function GET() {
  const key = process.env.FMP_API_KEY;
  if (!key) return NextResponse.json({ items: [], error: 'no data key' }, { headers: noCacheHeaders() });
  const [grades, targets, releases] = await Promise.all([
    get('grades-latest-news?page=0&limit=60', key),
    get('price-target-latest-news?page=0&limit=60', key),
    get('news/press-releases-latest?page=0&limit=60', key),
  ]);
  const items = mergeStreet([...grades.map(fromGrade), ...targets.map(fromTarget), ...releases.map(r => fromRelease(r))]).slice(0, 120);
  return NextResponse.json({ items, counts: { grades: grades.length, targets: targets.length, releases: releases.length } },
    { headers: cacheHeaders({ sMaxAge: 300, swr: 900 }) });
}
