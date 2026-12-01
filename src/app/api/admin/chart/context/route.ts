// app/api/admin/chart/context/route.ts — what the CTT dashboard knows about one ticker, for the
// chart's side panel (/admin/chart). Admin cookie only.
//
// GET ?s=NVDA → { hits: [{ src, label, tier, checks, reds }], rs, rsAsOf, rsReason }
//
//   hits — every scan list that has the ticker today, with the SAME checklist colour the card
//          shows (lib/scans/edge checkedFor), in the order the trade log uses.
//   rs   — the nightly RS rating (lib/indicators/rs, the shared lookup every scanner uses).
//
// Cost (30 Nov 2026): one KV mget of 10 keys (8 scan lists + exposure + system scores) and one
// KV get of the RS map, per symbol the owner opens; browser-cached 60 s. Admin-only, so flat in
// subscribers. The RS map is the big read (~4,300 ratings); measure it before opening this up.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { setMarketUp, setGroups } from '@/lib/scans/checklist';
import { checkedFor } from '@/lib/scans/edge';
import { EXPOSURE_KEY } from '@/lib/exposure';
import { SYSTEM_SCORES_KEY } from '@/lib/system';
import { loadRsRatings } from '@/lib/indicators/rs';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

/* [KV key, label, the scan's source key] — the trade log's list (app/api/admin/trades). */
const SOURCES: [string, string, string][] = [
  ['stocks_in_play_v6', 'Stocks in Play', 'sip'], ['ep9m_v1', 'EP9M', 'ep9m'],
  ['swing_candidates_v1', 'Swing', 'swing'], ['consol_1021_v1', '10/21', 'coil'], ['vcp_v1', 'VCP', 'vcp'],
  ['daily_setups_v6', 'Daily', 'daily'], ['dvol_rows_v1', '$Vol', 'dvol'], ['hrs_results_v1', 'HRS', 'hrs'],
];

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });

  const [vals, rs] = await Promise.all([
    kv.mget<unknown[]>(...SOURCES.map(x => x[0]), EXPOSURE_KEY, SYSTEM_SCORES_KEY),
    loadRsRatings(),
  ]);
  const ex = vals[SOURCES.length] as { qqq?: number; sma200?: number } | null;
  const sc = vals[SOURCES.length + 1] as { group?: Record<string, number> } | null;
  setMarketUp(ex && typeof ex.qqq === 'number' && typeof ex.sma200 === 'number' ? ex.qqq > ex.sma200 : null);
  setGroups(sc?.group ?? null);

  const hits: { src: string; label: string; tier: string | null; checks: [string, boolean | null][]; reds: string[]; rs: number | null; stage: string | null }[] = [];
  for (let i = 0; i < SOURCES.length; i++) {
    const v = vals[i] as unknown;
    const rows = (Array.isArray(v) ? v : (v as { rows?: unknown[] } | null)?.rows ?? []) as Record<string, unknown>[];
    const row = rows.find(r => String(r?.ticker ?? r?.symbol ?? r?.t ?? '').toUpperCase() === s);
    if (!row) continue;
    const c = checkedFor(SOURCES[i][2], row);
    hits.push({
      src: SOURCES[i][2], label: SOURCES[i][1], tier: c?.tier ?? null,
      checks: c ? c.checks.map(k => [k.label, k.ok] as [string, boolean | null]) : [], reds: c?.reds ?? [],
      rs: typeof row.rs === 'number' ? row.rs : null, stage: typeof row.stage === 'string' ? row.stage : null,
    });
  }

  return NextResponse.json(
    { s, hits, rs: rs.get(s), rsAsOf: rs.asOf, rsReason: rs.reason },
    { headers: { 'Cache-Control': 'private, max-age=60' } },
  );
}
