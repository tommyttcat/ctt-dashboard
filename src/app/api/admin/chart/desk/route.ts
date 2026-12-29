// app/api/admin/chart/desk/route.ts — TapeDeck's Trading Desk (lib/desk). Admin cookie only.
//
// Cost (26 Dec 2026): one KV mget of 13 keys per read (about half a MB), no writes, plus the edge-cached earnings dates. Every 5
// minutes all day while TapeDeck is open (lib/chart/deskFeed); browser-cached 60 s. The volume leaders' usual volume: ~4 KB of FMP
// per name, once a day. Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { setEarnings, setGroups, setMarketUp } from '@/lib/scans/checklist';
import { checkedFor } from '@/lib/scans/edge';
import { EXPOSURE_KEY } from '@/lib/exposure';
import { SYSTEM_SCORES_KEY } from '@/lib/system';
import { CATALYSTS_KEY, type CatalystsPayload } from '@/lib/catalysts';
import { buildDesk, leaderRows, type Desk } from '@/lib/desk';
import { LEADERS_LIVE_KEY } from '@/lib/leaders';
import { infoOf } from '@/lib/runnerInfo';
import { RUNNERS_KEY, finishActive, type Runner, type RunnersStored } from '@/lib/scans/runners';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

/* [KV key, label, the scan's source key] — the same list the side panel reads (app/api/admin/chart/context). */
const SOURCES: [string, string, string][] = [
  ['stocks_in_play_v6', 'Stocks in Play', 'sip'], ['ep9m_v1', 'EP9M', 'ep9m'],
  ['swing_candidates_v1', 'Swing', 'swing'], ['consol_1021_v1', '10/21', 'coil'], ['vcp_v1', 'VCP', 'vcp'],
  ['daily_setups_v6', 'Daily', 'daily'], ['dvol_rows_v1', '$Vol', 'dvol'],
  [LEADERS_LIVE_KEY, 'Liquid Leaders', 'leaders'],   // 29 Dec 2026: in for Hidden RS, same size (55 KB against 54)
];

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const [vals, dates] = await Promise.all([
      kv.mget<unknown[]>(...SOURCES.map(x => x[0]), EXPOSURE_KEY, SYSTEM_SCORES_KEY, CATALYSTS_KEY, 'last_scan_time_v6', RUNNERS_KEY),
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
      if (src === 'leaders') return { src, label, rows: leaderRows(v as Parameters<typeof leaderRows>[0]), tierOf: () => null };
      const rows = (Array.isArray(v) ? v : (v as { rows?: unknown[] } | null)?.rows ?? []) as Record<string, unknown>[];
      return { src, label, rows, tierOf: (r: Record<string, unknown>) => checkedFor(src, r)?.tier ?? null };
    });
    const at = Number(vals[n + 3]);
    const desk = buildDesk({ scans, catalysts: vals[n + 2] as CatalystsPayload | null, exposure: ex, asOf: Number.isFinite(at) && at > 0 ? at : null });
    /* Highest volume: the whole market from the minute tick; until its first run, whatever the scans carry. */
    const st = vals[n + 4] as RunnersStored | null; let volume: Desk['volume'] = null;
    if (st?.at && st.act?.length) {
      const day = new Date(st.at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), avg = new Map<string, number | null>();
      await Promise.all(st.act.map(async r => { try { avg.set(r.t, (await infoOf(r.t, day)).avg); } catch { /* shown without RVOL this time */ } }));
      volume = { at: st.at, all: true, rows: finishActive(st.act, st.at, t => avg.get(t)) };
    } else if (desk.asOf) {
      const by = new Map<string, Runner>(), avg = new Map<string, number>(), num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      for (const s of scans) for (const r of s.rows) {
        const t = String(r.ticker ?? r.symbol ?? '').toUpperCase(), vol = num(r.vol), price = num(r.price);
        if (t && price >= 3 && vol > (by.get(t)?.vol ?? 0)) { by.set(t, { t, price, pct: num(r.changePct), vol }); if (num(r.avgVol)) avg.set(t, num(r.avgVol)); }
      }
      volume = { at: desk.asOf, all: false, rows: finishActive([...by.values()].sort((a, b) => b.vol - a.vol).slice(0, 12), desk.asOf, t => avg.get(t)) };
    }
    return NextResponse.json({ ...desk, volume, earningsChecked: !!dates }, { headers: { 'Cache-Control': 'private, max-age=60' } });
  } catch {
    return NextResponse.json({ error: 'read failed' }, { status: 500 });
  }
}
