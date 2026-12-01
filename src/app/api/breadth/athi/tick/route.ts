// app/api/breadth/athi/tick/route.ts — one ATHI / ATLO sample (lib/breadth/athi), every minute 7:00-16:00 ET.
//
// v2 (owner, 1 Dec 2026): Polygon's snapshot of EVERY US ticker, one call (~13,000 rows; measured
// 1.47 MB compressed / 5.4 MB JSON, 0.8 s). The Starter plan is 15 minutes delayed, Advanced real time;
// each sample is stamped with the data's own time (the newest row update), so either way the line sits
// under the price it describes, and an upgrade needs no change here.
//
// v3 (owner, 1 Dec 2026): FMP first — its Exchange Stock Quotes (NASDAQ, NYSE, AMEX; real time), which FMP
// confirmed the Ultimate plan unlocks. Until the plan is upgraded FMP answers "Restricted" and the run falls
// back to Polygon (delayed); a refusal is remembered 30 min per warm instance, so the fallback costs ~nothing.
// Ultimate's bandwidth cap is 150 GB / 30 days: the response reports the bytes each FMP pull took.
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

type Got = { quotes: Px[]; dataMs: number; source: 'fmp' | 'polygon'; info: Record<string, unknown> } | { error: string; info: Record<string, unknown> };

let fmpRefusedUntil = 0;   // per warm instance: FMP said "Restricted" (plan not upgraded yet)
/* The universe: Polygon's US ticker list (~13,000), refreshed hourly per warm instance. FMP's exchange lists
   (~23,600 rows) add mutual funds, SPAC units / rights and warrants: counted raw they read 2,120 / 2,104
   (1 Dec 12:52 ET); on Polygon's list 913 / 797, TradingView's scale (~1,000 / ~590). */
let universe: { set: Set<string>; at: number } | null = null;
async function polygonUniverse(): Promise<Set<string> | null> {
  if (universe && Date.now() - universe.at < 3600_000) return universe.set;
  const got = await fromPolygon();
  if ('error' in got) return universe?.set ?? null;
  return universe!.set;
}
const FMP_EXCHANGES = ['NASDAQ', 'NYSE', 'AMEX'];

/** FMP Exchange Stock Quotes, the three US exchanges. null = not available (no key / refused / failed) → Polygon. */
async function fromFmp(): Promise<Got | null> {
  const key = process.env.FMP_API_KEY;
  if (!key || Date.now() < fmpRefusedUntil) return null;
  let bytes = 0;
  const lists = await Promise.all(FMP_EXCHANGES.map(async ex => {
    const r = await fetch(`https://financialmodelingprep.com/stable/batch-exchange-quote?exchange=${ex}&short=false&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) }).catch(() => null);
    const text = r ? await r.text().catch(() => '') : '';
    bytes += text.length;
    if (!r || r.status === 402 || r.status === 403 || /^Restricted/.test(text)) return 'refused' as const;
    try { const j = JSON.parse(text); return Array.isArray(j) ? (j as Record<string, unknown>[]) : null; } catch { return null; }
  }));
  if (lists.includes('refused')) { fmpRefusedUntil = Date.now() + 30 * 60_000; return null; }
  const uni = await polygonUniverse();
  const all = lists.flatMap(l => (Array.isArray(l) ? l : []));
  const rows = uni ? all.filter(q => uni.has(String(q.symbol))) : all.filter(q => /^[A-Z]{1,5}$/.test(String(q.symbol)));
  if (rows.length < 3000) return null;   // short or failed: Polygon this minute
  let newest = 0;
  const quotes: Px[] = rows.map(q => {
    const ts = Number(q.timestamp) || 0;
    if (ts > newest) newest = ts;
    return { price: Number(q.price) || 0, high: Number(q.dayHigh) || 0, low: Number(q.dayLow) || 0, volume: Number(q.volume) || 0 };
  });
  return { quotes, dataMs: newest * 1000, source: 'fmp', info: { rows: rows.length, fmpRows: all.length, universe: uni?.size ?? null, fmpBytes: bytes } };
}

/** Polygon's snapshot of every US ticker (15 min delayed on Starter). */
async function fromPolygon(): Promise<Got> {
  const key = process.env.POLYGON_API_KEY;
  if (!key) return { error: 'no data key', info: {} };
  const res = await fetch(`https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers?apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(25000) }).catch(() => null);
  const j = res?.ok ? await res.json().catch(() => null) : null;
  const rows: Row[] = Array.isArray(j?.tickers) ? j.tickers : [];
  if (rows.length < 5000) return { error: 'snapshot came back short', info: { rows: rows.length, status: res?.status ?? null } };
  // The data's time: the newest row update (nanoseconds). Delayed plan ≈ 15 min behind the clock.
  let newest = 0;
  const quotes: Px[] = [];
  universe = { set: new Set(rows.map(r => String(r.ticker))), at: Date.now() };   // also the FMP universe
  for (const r of rows) {
    if (r.updated && r.updated > newest) newest = r.updated;
    const d = r.day ?? {};
    quotes.push({ price: Number(r.lastTrade?.p || r.min?.c || d.c || 0), high: Number(d.h || 0), low: Number(d.l || 0), volume: Number(d.v || 0) });
  }
  return { quotes, dataMs: newest ? Math.floor(newest / 1e6) : 0, source: 'polygon', info: { rows: rows.length } };
}

interface Row { ticker?: string; updated?: number; day?: { h?: number; l?: number; c?: number; v?: number }; min?: { c?: number }; lastTrade?: { p?: number } }

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const now = Date.now(), wall = etMinute(now);
  if (wall < PRE || wall > CLOSE + 25) return NextResponse.json({ success: true, skipped: 'outside 7:00-16:25 ET', etMinute: wall });
  if (!isTradingDay(new Date(now))) return NextResponse.json({ success: true, skipped: 'not a trading day' });
  // Bandwidth (FMP Ultimate: 150 GB / 30 days; a pull is 1.98 MB compressed, 10.5 MB raw): every minute in
  // regular hours, every 5 minutes before the open.
  if (wall < 570 && wall % 5 !== 0) return NextResponse.json({ success: true, skipped: 'pre-market: every 5 minutes', etMinute: wall });
  const got = (await fromFmp()) ?? (await fromPolygon());
  if ('error' in got) return NextResponse.json({ success: false, skipped: `${got.error} — sample not saved`, ...got.info }, { status: 502 });
  const { quotes, dataMs: dm, source, info } = got;
  const dataMs = dm || now;
  const m = etMinute(dataMs), date = etDay(dataMs);
  if (date !== etDay(now) || m < PRE || m > CLOSE) return NextResponse.json({ success: true, skipped: 'data outside today 7:00-16:00 ET', dataEt: m, date });

  const c = countAt(quotes);
  const dayKey = athiDayKey(date);
  const len = await kv.rpush(dayKey, encodeSample({ m, ...c }));
  if (len === 1) await kv.expire(dayKey, ATHI_DAY_TTL);
  // The day's close: every sample from 15:55 overwrites the date's field, so the last one before 16:00 stands
  // (after-hours trades move the data time past 16:00, so a sample stamped exactly 16:00 may never come).
  if (m >= CLOSE - 5) await kv.hset(ATHI_DAILY_HASH, { [date]: `${c.h},${c.l}` });
  return NextResponse.json({ success: true, source, date, dataEt: m, lagMin: Math.round((now - dataMs) / 60000), athi: c.h, atlo: c.l, traded: c.n, ...info });
}
