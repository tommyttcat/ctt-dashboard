// app/api/large-orders/tick/route.ts — keeps the Institutional Buys card current (lib/largeOrders). Vercel cron every 3 minutes,
// 9:33 AM to 7 PM ET on trading days: asks Webull for the 50 stocks whose answer is oldest, so ~150 names go round every ~9
// minutes. After 4:20 PM it runs only until every name has its after-the-close answer, then skips.
//
// COST: 50 Webull capital-flow calls a run (limit 60 a minute on that endpoint; the scorecard uses ~2). KV: 1 GET + 1 SET a run
// (~150 runs a day, ~50 KB each way), plus one MGET of the Liquid Leaders state, $Vol rows and stages and one RS GET an hour
// (~0.5 MB, 8 a day). Flat in users: the card reads /latest through the CDN.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { authorized } from '@/lib/apiAuth';
import { etParts } from '@/lib/etCron';
import { etDateString, isTradingDay } from '@/lib/marketCalendar';
import { loadRsRatings } from '@/lib/indicators/rs';
import { LEADERS_STATE_KEY, type LeadersState } from '@/lib/leaders';
import { STAGE_MAP_KEY, type StageMapState } from '@/lib/stageBreadth';
import { webullCapitalFlow, webullConfigured } from '@/lib/webull';
import { LARGE_ORDERS_KEY, LO, nameOf, nextUp, type LoState, type LoUni } from '@/lib/largeOrders';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function universe(): Promise<LoUni[]> {
  const [[state, dvol, stages], rs] = await Promise.all([
    kv.mget<[LeadersState | null, { ticker?: string }[] | null, StageMapState | null]>(LEADERS_STATE_KEY, 'dvol_rows_v1', STAGE_MAP_KEY),
    loadRsRatings(),
  ]);
  const names = state?.names ?? {};
  const base = Object.entries(names).filter(([, h]) => !h.etf && h.adv > 0 && (h.chk?.[0] ?? 0) > 0)
    .sort((a, b) => b[1].adv * b[1].chk![0] - a[1].adv * a[1].chk![0]).slice(0, LO.base).map(([t]) => t);
  const movers = (Array.isArray(dvol) ? dvol : []).map(r => String(r?.ticker ?? '').toUpperCase()).filter(t => names[t] && !names[t].etf && !base.includes(t)).slice(0, LO.movers);
  return [...base, ...movers].map(t => ({ t, n: names[t].n, prof: names[t].prof?.map(Math.round), pre: names[t].pre != null ? Math.round(names[t].pre!) : undefined, rs: rs.available ? rs.get(t) : null, stg: stages?.stage?.[t] ?? null }));
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ success: false, error: 'unauthorized' }, { status: 401 });
  const et = etParts(), min = et.hour * 60 + et.minute, today = etDateString();
  if (!isTradingDay(today) || min < 573 || min >= 1140) return NextResponse.json({ success: true, skipped: 'outside 9:33 AM - 7 PM ET on a trading day', etNow: et.hhmm });
  if (!webullConfigured()) return NextResponse.json({ success: false, error: 'live feed not configured' }, { status: 500 });

  const now = Date.now();
  const state = (await kv.get<LoState>(LARGE_ORDERS_KEY)) ?? { uniAt: 0, uniDay: '', uni: [], names: {} };
  if (!state.uni.length || state.uniDay !== today || (min < 960 && now - state.uniAt > 3_600_000)) {
    const uni = await universe().catch(e => { console.error('LARGE_ORDERS_UNIVERSE', String(e?.message || e).slice(0, 160)); return [] as LoUni[]; });
    if (uni.length >= 50) {
      const keep = new Set(uni.map(u => u.t));
      Object.assign(state, { uni, uniAt: now, uniDay: today, names: Object.fromEntries(Object.entries(state.names).filter(([t]) => keep.has(t))) });
    }
  }
  if (!state.uni.length) return NextResponse.json({ success: false, error: 'no universe yet' }, { status: 503 });

  // After 4:20 PM only names without an after-the-close answer.
  const final = now - (min - 980) * 60_000;   // 4:20 PM today
  const ask = nextUp(state.uni, state.names, LO.perRun).filter(t => min < 980 || (state.names[t]?.at ?? 0) < final);
  if (!ask.length) return NextResponse.json({ success: true, skipped: 'every name has its after-the-close answer' });

  let got = 0, errors = 0, stop = false, why = '', k = 0;
  const worker = async () => {
    while (k < ask.length && !stop) {
      const t = ask[k++];
      try {
        const x = nameOf(await webullCapitalFlow(t, 5), Date.now());
        if (x) { state.names[t] = x; got++; } else errors++;
      } catch (e) {
        errors++; why = String((e as Error)?.message || e).slice(0, 120);
        if (/429/.test(why)) stop = true;   // never push past the limit
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  if (got || state.uniAt === now) await kv.set(LARGE_ORDERS_KEY, state, { ex: 5 * 86_400 });
  console.log(`[large-orders] asked ${ask.length} got ${got} errors ${errors} names ${Object.keys(state.names).length}/${state.uni.length} ${why}`);
  return NextResponse.json({ success: got > 0, asked: ask.length, got, errors, why: why || undefined, names: Object.keys(state.names).length, universe: state.uni.length }, { status: got > 0 ? 200 : 502 });
}
