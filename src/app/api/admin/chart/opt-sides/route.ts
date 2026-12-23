// app/api/admin/chart/opt-sides/route.ts — contracts bought and sold today in up to 12 option contracts, from Webull's single trades
// (lib/chart/optSides). Admin only, read only. GET ?c=SOXL270219P00030000,… → { sides: { [contract]: Sides }, delay }, or 502 when Webull
// refuses them all (its options feed can need its own subscription for the API); the list then simply shows no split.
// Cost: one Webull call a contract (300 a minute on that endpoint), kept 4 minutes per instance. Asked only by the Options tab, after each
// options update (5 minutes). No KV. Owner only, flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { webullConfigured, webullGet } from '@/lib/webull';
import { SIDES, tally, type Sides } from '@/lib/chart/optSides';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const KEEP_MS = 4 * 60_000, AT_ONCE = 6;
const kept = new Map<string, { at: number; s: Sides; delay: number | null }>();

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  const want = [...new Set((req.nextUrl.searchParams.get('c') || '').toUpperCase().split(','))].filter(c => /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(c)).slice(0, 12);
  if (!want.length) return NextResponse.json({ error: 'no contracts' }, { status: 400, headers: NO_STORE });
  if (!webullConfigured()) return NextResponse.json({ error: 'not Webull' }, { status: 404, headers: NO_STORE });
  const from = Date.now(), day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(from);
  const sides: Record<string, Sides> = {}, left = [...want];
  let error: string | null = null, delay: number | null = null, failed = 0;
  const reader = async () => {
    for (let c = left.shift(); c; c = left.shift()) {
      let k = kept.get(c);
      if (!k || Date.now() - k.at >= KEEP_MS) {
        try {
          const j = await webullGet<{ result?: unknown; delay_minutes?: unknown } | unknown[]>('/market-data/options/ticks/list', { symbol: c, category: 'US_OPTION', count: String(SIDES.count) });
          const d = Array.isArray(j) ? null : Number(j?.delay_minutes);
          k = { at: Date.now(), s: tally(Array.isArray(j) ? j : j?.result, day), delay: d != null && Number.isFinite(d) ? d : null };
          kept.set(c, k);
          if (kept.size > 200) kept.delete(kept.keys().next().value!);
        } catch (e) { failed++; error ??= String((e as Error)?.message ?? e).slice(0, 200); continue; }
      }
      sides[c] = k.s; delay ??= k.delay;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, reader));
  console.log('[chart/opt-sides]', JSON.stringify({ asked: want.length, failed, error, delay, ms: Date.now() - from, top: Object.entries(sides).slice(0, 4) }));
  if (failed === want.length) return NextResponse.json({ error }, { status: 502, headers: NO_STORE });
  return NextResponse.json({ sides, delay }, { headers: NO_STORE });
}
