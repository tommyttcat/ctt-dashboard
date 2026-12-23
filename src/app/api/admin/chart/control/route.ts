// app/api/admin/chart/control/route.ts — dollars bought and sold in one stock today, from Webull's money flow (lib/chart/control). Admin only.
// GET ?s=SOXS → FlowRead + { s }, or { s, none } when Webull has none.
// Cost: one Webull capital-flow call (60 a minute on that endpoint, shared with the Large Orders cron's 50 a run), kept 45 s per instance.
// Asked once a minute for up to 4 tickers on screen (lib/chart/controlFeed). No KV. Owner only, flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { webullCapitalFlow, webullConfigured } from '@/lib/webull';
import type { FlowRead } from '@/lib/chart/control';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;
const KEEP_MS = 45_000;
const kept = new Map<string, FlowRead>();

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z.]{0,7}$/.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: NO_STORE });
  if (!webullConfigured()) return NextResponse.json({ error: 'not Webull' }, { status: 404, headers: NO_STORE });
  const had = kept.get(s);
  if (had && Date.now() - had.at < KEEP_MS) return NextResponse.json({ s, ...had }, { headers: NO_STORE });
  try {
    const days = (await webullCapitalFlow(s, 2)).filter(d => /^\d{8}$/.test(d.date)).sort((a, b) => a.date.localeCompare(b.date)), d = days[days.length - 1];
    if (!d) return NextResponse.json({ s, none: true }, { headers: NO_STORE });
    const r: FlowRead = { at: Date.now(), date: d.date, in: Math.round(d.largeIn + d.mediumIn + d.smallIn), out: Math.round(d.largeOut + d.mediumOut + d.smallOut), bigIn: Math.round(d.largeIn), bigOut: Math.round(d.largeOut) };
    kept.set(s, r);
    if (kept.size > 60) kept.delete(kept.keys().next().value!);
    console.log('[chart/control]', s, JSON.stringify(r));
    return NextResponse.json({ s, ...r }, { headers: NO_STORE });
  } catch (e) {
    const why = String((e as Error)?.message ?? e).slice(0, 200);
    console.warn('[chart/control]', s, why);
    return NextResponse.json({ error: why }, { status: 502, headers: NO_STORE });
  }
}
