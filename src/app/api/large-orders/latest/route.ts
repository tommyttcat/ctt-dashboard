// app/api/large-orders/latest/route.ts — the Institutional Buys card's rows (lib/largeOrders). Read only: one KV GET behind the
// CDN (SCAN profile, 60 s), so flat in users.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { CACHE, cacheHeaders, noCacheHeaders } from '@/lib/httpCache';
import { LARGE_ORDERS_KEY, buildRows, type LoState } from '@/lib/largeOrders';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const state = await kv.get<LoState>(LARGE_ORDERS_KEY);
    if (!state?.uni?.length) return NextResponse.json({ success: true, session: null, asOf: null, checked: 0, universe: 0, buy: [], sell: [] }, { headers: noCacheHeaders() });
    return NextResponse.json(buildRows(state), { headers: cacheHeaders(CACHE.SCAN) });
  } catch (e) {
    return NextResponse.json({ success: false, error: String((e as Error)?.message || e).slice(0, 120), buy: [], sell: [] }, { status: 500, headers: noCacheHeaders() });
  }
}
