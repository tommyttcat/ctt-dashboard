// GET /api/admin/chart/news-flags?s=AAPL,BE,… → { flags: { BE: true, … } } — which watchlist tickers
// have news behind them, for the small yellow ★ on the chart's watchlists (owner, 1 Dec 2026).
// "News" = what CTT already holds: a scan row's headline / specific catalyst tag / article link, or
// the morning catalyst routine's read (last 20 h). Admin only.
//
// Cost: ONE KV mget (the 8 scan lists + catalysts_v1 — the keys /api/admin/chart/context reads) per
// call; the chart asks every 10 min with its one sorted symbol list; private cache 10 min. No FMP or
// Polygon calls (per-row news lookups stay on hover). Flat in subscribers (admin-only).
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { CATALYSTS_KEY, type CatalystsPayload } from '@/lib/catalysts';

export const dynamic = 'force-dynamic';
const KEYS = ['stocks_in_play_v6', 'ep9m_v1', 'swing_candidates_v1', 'consol_1021_v1', 'vcp_v1', 'daily_setups_v6', 'dvol_rows_v1', 'hrs_results_v1'];
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const want = new Set((req.nextUrl.searchParams.get('s') || '').split(',').map(x => x.trim().toUpperCase()).filter(x => TICKER.test(x)).slice(0, 300));
  const flags: Record<string, true> = {};
  if (!want.size) return NextResponse.json({ flags });
  const vals = await kv.mget<unknown[]>(...KEYS, CATALYSTS_KEY);
  for (let i = 0; i < KEYS.length; i++) {
    const v = vals[i] as unknown;
    const rows = (Array.isArray(v) ? v : (v as { rows?: unknown[] } | null)?.rows ?? []) as Record<string, unknown>[];
    for (const r of rows) {
      const t = String(r?.ticker ?? r?.symbol ?? '').toUpperCase();
      if (!want.has(t) || flags[t]) continue;
      const tag = typeof r.catalyst === 'string' ? r.catalyst.replace(/\s*\(Delayed\)\s*$/i, '').trim() : '';
      const specific = !!tag && !/^technical/i.test(tag) && !/^(recent )?news$/i.test(tag);
      if ((typeof r.headline === 'string' && r.headline.trim()) || specific || (typeof r.catalystUrl === 'string' && /^https?:\/\//.test(r.catalystUrl))) flags[t] = true;
    }
  }
  const cp = vals[KEYS.length] as CatalystsPayload | null;
  if (cp?.runAt && Date.now() - new Date(cp.runAt).getTime() < 20 * 3600_000) {
    for (const c of [...(cp.ranked ?? []), ...(cp.passed ?? [])]) { const t = c.ticker?.toUpperCase(); if (t && want.has(t)) flags[t] = true; }
  }
  return NextResponse.json({ flags }, { headers: { 'Cache-Control': 'private, max-age=600' } });
}
