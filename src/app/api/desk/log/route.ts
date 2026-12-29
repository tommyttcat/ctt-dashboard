// app/api/desk/log/route.ts — the Trading Desk keeps score of its own picks (lib/deskLog has the rules). Cron only.
//
// ET 9:25 saves the premarket list, 11:00 the day trades, 15:50 the swings, 16:35 scores whatever has finished. vercel.json fires each at
// both UTC hours it can fall on; the run that is an hour out stops at slotAt() having read nothing.
//
// Cost: 4 working runs a trading day, 4 empty ones. A save is one Desk read (lib/deskLive) + 1 KV read + 1 write; the scoring run 1 read
// + 2 writes, one Webull bars call per pick and one small FMP daily read per finished swing. Flat in users.

import { NextResponse, type NextRequest } from 'next/server';
import { kv } from '@vercel/kv';
import { authorized } from '@/lib/apiAuth';
import { readDesk } from '@/lib/deskLive';
import { etClock } from '@/lib/chart/indicators';
import { closeMinutes, isTradingDay, nextTradingDay, sessionsBetween } from '@/lib/marketCalendar';
import { webullBars } from '@/lib/webull';
import { DESK_LOG_KEY, DESK_RECAP_KEY, intradayMove, picksOf, recapOf, recKey, slotAt, swingMove, type PickRec } from '@/lib/deskLog';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const now = Date.now(), { date, mins } = etClock(now), slot = isTradingDay(date) ? slotAt(mins, closeMinutes(date).close) : null;
  if (!slot) return NextResponse.json({ success: true, skipped: 'not a Desk slot', etMinute: mins });
  const live = process.env.VERCEL_ENV === 'production';
  const all = (await kv.hgetall<Record<string, PickRec>>(DESK_LOG_KEY)) ?? {};

  if (slot !== 'score') {
    const desk = await readDesk(req.nextUrl.origin, now);
    let until = date; for (let i = 0; i < 10; i++) until = nextTradingDay(until);
    const recs = picksOf(desk, slot, date, now, until, all).filter(r => !all[recKey(r)]);
    if (live && recs.length) await kv.hset(DESK_LOG_KEY, Object.fromEntries(recs.map(r => [recKey(r), r])));
    return NextResponse.json({ success: true, slot, saved: recs.map(r => r.t), preError: desk.preError });
  }

  const due = Object.values(all).filter(r => r.r == null && !r.v && r.until <= date), bars = new Map<string, Promise<{ t: number; o: number; c: number }[]>>();
  const five = (s: string) => { if (!bars.has(s)) bars.set(s, webullBars(s, 'M5', 500, { sessions: ['RTH'] }).catch(() => [])); return bars.get(s)!; };
  const daily = async (s: string, from: string, to: string) => {
    const r = await fetch(`https://financialmodelingprep.com/stable/historical-price-eod/full?symbol=${encodeURIComponent(s)}&from=${from}&to=${to}&apikey=${(process.env.FMP_API_KEY || '').trim()}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) }).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    return (Array.isArray(j) ? j as { date: string; open: number; close: number }[] : []).map(b => ({ d: b.date, o: b.open, c: b.close })).sort((a, b) => a.d.localeCompare(b.d));
  };
  const move = async (s: string, r: PickRec) => {
    if (r.k === 'swing') return swingMove(await daily(s, r.on, r.until), r.on, r.until);
    const day = (await five(s)).filter(b => { const k = etClock(b.t); return k.date === r.on && k.mins >= 570 && k.mins < closeMinutes(r.on).close; });
    return intradayMove(day, r.at);
  };
  const saved: Record<string, PickRec> = {};
  await five('QQQ');
  for (let i = 0; i < due.length; i += 6) await Promise.all(due.slice(i, i + 6).map(async r => {
    const [a, q] = await Promise.all([move(r.t, r), move('QQQ', r)]);
    if (a != null && q != null) saved[recKey(r)] = { ...r, r: a, q };
    else if (sessionsBetween(r.until, date) > 5) saved[recKey(r)] = { ...r, v: true };
  }));
  Object.assign(all, saved);
  const recap = recapOf(all, date, Object.keys(saved));
  if (live) await Promise.all([Object.keys(saved).length ? kv.hset(DESK_LOG_KEY, saved) : null, kv.set(DESK_RECAP_KEY, recap)]);
  return NextResponse.json({ success: true, slot, due: due.length, scored: Object.keys(saved).length, recap });
}
