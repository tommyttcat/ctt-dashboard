// app/api/breadth/athi/tick/route.ts — one ATHI / ATLO sample (lib/breadth/athi), every minute 7:00-16:00 ET.
//
// v2 (owner, 1 Dec 2026): Polygon's snapshot of EVERY US ticker, one call (~13,000 rows; measured
// 1.47 MB compressed / 5.4 MB JSON, 0.8 s). The Starter plan is 15 minutes delayed, Advanced real time;
// each sample is stamped with the data's own time (the newest row update), so either way the line sits
// under the price it describes, and an upgrade needs no change here.
//
// Vercel cron "* 11-21 * * 1-5" (UTC, both sides of DST). Gate: ET clock 7:00-16:25 (room for the delay),
// data time 7:00-16:00. A working run: 1 Polygon call, KV RPUSH (+ EXPIRE on the day's first), and from the
// 15:55 data minute an HSET of the close (one field per date, the last write wins). Flat in users: nothing a reader does runs this.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { authorized } from '@/lib/apiAuth';
import { isTradingDay } from '@/lib/marketCalendar';
import { etMinute } from '@/lib/orb';
import { ATHI_DAILY_HASH, ATHI_DAY_TTL, athiDayKey, countAt, encodeSample, type Px } from '@/lib/breadth/athi';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const PRE = 7 * 60, CLOSE = 16 * 60;
const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

interface Row { ticker?: string; updated?: number; day?: { h?: number; l?: number; c?: number; v?: number }; min?: { c?: number }; lastTrade?: { p?: number } }

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const now = Date.now(), wall = etMinute(now);
  if (wall < PRE || wall > CLOSE + 25) return NextResponse.json({ success: true, skipped: 'outside 7:00-16:25 ET', etMinute: wall });
  if (!isTradingDay(new Date(now))) return NextResponse.json({ success: true, skipped: 'not a trading day' });
  const key = process.env.POLYGON_API_KEY;
  if (!key) return NextResponse.json({ success: false, error: 'no data key' }, { status: 500 });

  const res = await fetch(`https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers?apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(25000) }).catch(() => null);
  const j = res?.ok ? await res.json().catch(() => null) : null;
  const rows: Row[] = Array.isArray(j?.tickers) ? j.tickers : [];
  if (rows.length < 5000) return NextResponse.json({ success: false, skipped: 'snapshot came back short — sample not saved', rows: rows.length, status: res?.status ?? null }, { status: 502 });

  // The data's time: the newest row update (nanoseconds). Delayed plan ≈ 15 min behind the clock.
  let newest = 0;
  const quotes: Px[] = [];
  for (const r of rows) {
    if (r.updated && r.updated > newest) newest = r.updated;
    const d = r.day ?? {};
    quotes.push({ price: Number(r.lastTrade?.p || r.min?.c || d.c || 0), high: Number(d.h || 0), low: Number(d.l || 0), volume: Number(d.v || 0) });
  }
  const dataMs = newest ? Math.floor(newest / 1e6) : now;
  const m = etMinute(dataMs), date = etDay(dataMs);
  if (date !== etDay(now) || m < PRE || m > CLOSE) return NextResponse.json({ success: true, skipped: 'data outside today 7:00-16:00 ET', dataEt: m, date });

  const c = countAt(quotes);
  const dayKey = athiDayKey(date);
  const len = await kv.rpush(dayKey, encodeSample({ m, ...c }));
  if (len === 1) await kv.expire(dayKey, ATHI_DAY_TTL);
  // The day's close: every sample from 15:55 overwrites the date's field, so the last one before 16:00 stands
  // (after-hours trades move the data time past 16:00, so a sample stamped exactly 16:00 may never come).
  if (m >= CLOSE - 5) await kv.hset(ATHI_DAILY_HASH, { [date]: `${c.h},${c.l}` });
  return NextResponse.json({ success: true, date, dataEt: m, lagMin: Math.round((now - dataMs) / 60000), athi: c.h, atlo: c.l, traded: c.n, rows: rows.length });
}
