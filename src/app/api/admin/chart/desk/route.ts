// app/api/admin/chart/desk/route.ts — TapeDeck's Trading Desk (lib/desk). Admin cookie only.
//
// Cost (26 Dec 2026): one KV mget of 12 keys per read, no writes, plus the edge-cached earnings dates. Fetched when the
// tab opens and every 5 minutes while it stays on screen; browser-cached 60 s. Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { setEarnings, setGroups, setMarketUp } from '@/lib/scans/checklist';
import { checkedFor } from '@/lib/scans/edge';
import { EXPOSURE_KEY } from '@/lib/exposure';
import { SYSTEM_SCORES_KEY } from '@/lib/system';
import { CATALYSTS_KEY, type CatalystsPayload } from '@/lib/catalysts';
import { buildDesk } from '@/lib/desk';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

/* [KV key, label, the scan's source key] — the same list the side panel reads (app/api/admin/chart/context). */
const SOURCES: [string, string, string][] = [
  ['stocks_in_play_v6', 'Stocks in Play', 'sip'], ['ep9m_v1', 'EP9M', 'ep9m'],
  ['swing_candidates_v1', 'Swing', 'swing'], ['consol_1021_v1', '10/21', 'coil'], ['vcp_v1', 'VCP', 'vcp'],
  ['daily_setups_v6', 'Daily', 'daily'], ['dvol_rows_v1', '$Vol', 'dvol'], ['hrs_results_v1', 'HRS', 'hrs'],
];

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const [vals, dates] = await Promise.all([
      kv.mget<unknown[]>(...SOURCES.map(x => x[0]), EXPOSURE_KEY, SYSTEM_SCORES_KEY, CATALYSTS_KEY, 'last_scan_time_v6'),
      fetch(new URL('/api/earnings/upcoming', req.nextUrl.origin), { signal: AbortSignal.timeout(5000) })
        .then(r => (r.ok ? r.json() : null)).then(j => (j?.ok ? j.dates as Record<string, string> : null)).catch(() => null),
    ]);
    const n = SOURCES.length;
    const ex = vals[n] as { qqq?: number; sma200?: number; breadth?: number | null } | null;
    setMarketUp(ex && typeof ex.qqq === 'number' && typeof ex.sma200 === 'number' ? ex.qqq > ex.sma200 : null);
    setGroups((vals[n + 1] as { group?: Record<string, number> } | null)?.group ?? null);
    if (dates) setEarnings(dates);
    const scans = SOURCES.map(([, label, src], i) => {
      const v = vals[i] as unknown;
      const rows = (Array.isArray(v) ? v : (v as { rows?: unknown[] } | null)?.rows ?? []) as Record<string, unknown>[];
      return { src, label, rows, tierOf: (r: Record<string, unknown>) => checkedFor(src, r)?.tier ?? null };
    });
    const at = Number(vals[n + 3]);
    const desk = buildDesk({ scans, catalysts: vals[n + 2] as CatalystsPayload | null, exposure: ex, asOf: Number.isFinite(at) && at > 0 ? at : null });
    return NextResponse.json({ ...desk, earningsChecked: !!dates }, { headers: { 'Cache-Control': 'private, max-age=60' } });
  } catch {
    return NextResponse.json({ error: 'read failed' }, { status: 500 });
  }
}
