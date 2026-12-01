// app/api/breadth/athi/tick/route.ts — one ATHI / ATLO sample (lib/breadth/athi), every minute 9:30-16:00 ET.
//
// Vercel cron "* 13-21 * * 1-5" (UTC, both sides of DST); the ET window below is the real gate, so the
// firings outside it exit having read nothing. A working run (owner, 1 Dec 2026):
//   KV: GET the universe (a few KB; rebuilt from the Liquid Leaders state once a day, when that moves),
//       RPUSH the sample (+ EXPIRE on the day's first). At 16:00 also RPUSH the day's close to the daily list.
//   Webull: ceil(stocks / 100) ≈ 10 snapshot calls, one after another, against the 60/min shared limit.
// A sample with more than 10% of the universe missing is not saved — a gap, never a short count.
// Flat in users: nothing a reader does runs this.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { authorized } from '@/lib/apiAuth';
import { isTradingDay } from '@/lib/marketCalendar';
import { etMinute } from '@/lib/orb';
import { webullConfigured, webullSnapshot } from '@/lib/webull';
import { LEADERS_STATE_KEY, type LeadersState } from '@/lib/leaders';
import { ATHI_UNIVERSE_KEY, ATHI_DAILY_KEY, ATHI_DAY_TTL, athiDayKey, countAt, encodeSample, encodeDaily, type Px } from '@/lib/breadth/athi';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const OPEN = 9 * 60 + 30, CLOSE = 16 * 60;
const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

interface Universe { asOf: string; stocks: string[] }

async function universe(): Promise<Universe | null> {
  const u = await kv.get<Universe>(ATHI_UNIVERSE_KEY);
  // The Liquid Leaders nightly rebuilds its state after the close; pick it up once on the next session day.
  if (u?.stocks?.length && u.asOf === etDay(Date.now())) return u;
  const state = await kv.get<LeadersState>(LEADERS_STATE_KEY);
  const names = state?.names ? Object.entries(state.names).filter(([, h]) => !h.etf).map(([t]) => t).sort() : [];
  if (!names.length) return u?.stocks?.length ? u : null;
  const next = { asOf: etDay(Date.now()), stocks: names };
  await kv.set(ATHI_UNIVERSE_KEY, next);
  return next;
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const now = Date.now(), m = etMinute(now);
  if (m < OPEN || m > CLOSE) return NextResponse.json({ success: true, skipped: 'outside 9:30-16:00 ET', etMinute: m });
  if (!isTradingDay(new Date(now))) return NextResponse.json({ success: true, skipped: 'not a trading day' });
  if (!webullConfigured()) return NextResponse.json({ success: false, error: 'live feed not configured' }, { status: 500 });

  const u = await universe();
  if (!u) return NextResponse.json({ success: true, skipped: 'no universe yet (the Liquid Leaders nightly builds it)' });

  const quotes: Px[] = [];
  let errors = 0;
  for (let i = 0; i < u.stocks.length; i += 100) {
    const snaps = await webullSnapshot(u.stocks.slice(i, i + 100), 'US_STOCK').catch(e => { errors++; console.error('[athi tick]', String(e).slice(0, 200)); return []; });
    for (const q of snaps) quotes.push({ price: q.price, high: q.high, low: q.low, volume: q.volume });
  }
  const c = countAt(quotes);
  if (c.n < u.stocks.length * 0.9) {
    return NextResponse.json({ success: false, skipped: 'too few quotes — sample not saved', quoted: c.n, universe: u.stocks.length, errors }, { status: 502 });
  }
  const date = etDay(now), key = athiDayKey(date);
  const len = await kv.rpush(key, encodeSample({ m, ...c }));
  if (len === 1) await kv.expire(key, ATHI_DAY_TTL);
  // The close: one line in the daily list (D / W charts). Once per day — the 16:00 run only.
  if (m === CLOSE) await kv.rpush(ATHI_DAILY_KEY, encodeDaily({ d: date, h: c.h, l: c.l }));
  return NextResponse.json({ success: true, date, etMinute: m, athi: c.h, atlo: c.l, quoted: c.n, universe: u.stocks.length, errors });
}
