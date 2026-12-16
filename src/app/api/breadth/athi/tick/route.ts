// app/api/breadth/athi/tick/route.ts — one ATHI / ATLO sample (lib/breadth/athi) a minute, 7:00-16:00 ET,
// and the minute's real-time quotes for every scan (lib/liveQuotes).
//
// Source (owner, 1 Dec 2026 — "as real-time as I can without blowing the 150 GB"): FMP batch quotes (FMP
// Ultimate) for the traded US universe, ~11,000 tickers in ~12 calls of 1,000. FMP bills the uncompressed
// size: its whole-exchange quote measured 7.5 MB a minute (23,600 rows: funds, SPAC units, warrants…);
// the universe alone ≈ 5 MB (444 KB per 1,000 measured) — ~44 GB / 30 days at this schedule, ~29% of the cap.
// The universe, yesterday's volume and VWAP come from Polygon's snapshot of every US ticker, refreshed every
// 15 minutes per warm instance (Polygon: unlimited calls). If FMP fails, Polygon's snapshot (15 min delayed)
// counts the sample instead and no live quotes are written, so the scans fall back to Polygon too.
//
// Vercel cron "* 11-21 * * 1-5" (UTC, both sides of DST). ET clock 7:00-16:25; data time 7:00-16:00; before
// 9:30 every 5 minutes. A run: 1 Polygon call at most every 15 min, ~12 FMP calls, KV RPUSH (+ EXPIRE on the
// day's first), SET of the shared quotes in regular hours, HSET of the close from 15:55; every 10 minutes the Ripster Breadth
// step (lib/breadth/ripster: 2 GET + 2 SET, plus Polygon seeds for new names). Flat in users.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { authorized } from '@/lib/apiAuth';
import { isTradingDay } from '@/lib/marketCalendar';
import { etMinute } from '@/lib/orb';
import { ATHI_DAILY_HASH, ATHI_DAY_TTL, athiDayKey, countAt, encodeSample, type Px } from '@/lib/breadth/athi';
import { writeLiveQuotes, type LiveRow } from '@/lib/liveQuotes';
import { ripsterTick } from '@/lib/breadth/ripster';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const PRE = 7 * 60, OPEN = 9 * 60 + 30, CLOSE = 16 * 60;
const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

interface Row { ticker?: string; updated?: number; day?: { h?: number; l?: number; c?: number; v?: number; vw?: number }; prevDay?: { c?: number; v?: number }; min?: { c?: number }; lastTrade?: { p?: number } }

/* Polygon's snapshot: the universe (traded today or yesterday), yesterday's volume, VWAP. */
interface Slow { at: number; rows: Row[]; info: Map<string, { pv: number; vw: number | null }> }
let slow: Slow | null = null;
async function polygonSnap(maxAgeMs: number): Promise<Slow | null> {
  if (slow && Date.now() - slow.at < maxAgeMs) return slow;
  const key = process.env.POLYGON_API_KEY;
  if (!key) return slow;
  const res = await fetch(`https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers?apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(25000) }).catch(() => null);
  const j = res?.ok ? await res.json().catch(() => null) : null;
  const rows: Row[] = Array.isArray(j?.tickers) ? j.tickers : [];
  if (rows.length < 5000) return slow;
  const info = new Map<string, { pv: number; vw: number | null }>();
  for (const r of rows) {
    const t = String(r.ticker ?? '');
    if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(t)) continue;
    if (!((r.day?.v ?? 0) > 0 || (r.prevDay?.v ?? 0) > 0)) continue;
    info.set(t, { pv: Number(r.prevDay?.v ?? 0), vw: r.day?.vw ? Number(r.day.vw) : null });
  }
  slow = { at: Date.now(), rows, info };
  return slow;
}

type Got = { quotes: Px[]; live: LiveRow[] | null; dataMs: number; source: 'fmp' | 'polygon'; info: Record<string, unknown> } | { error: string; info: Record<string, unknown> };

/** FMP batch quotes for the universe, 1,000 tickers a call. null = unavailable → Polygon. */
async function fromFmp(): Promise<Got | null> {
  const key = process.env.FMP_API_KEY;
  const s = await polygonSnap(15 * 60_000);
  if (!key || !s) return null;
  const syms = [...s.info.keys()];
  let bytes = 0;
  const chunks: string[][] = [];
  for (let i = 0; i < syms.length; i += 1000) chunks.push(syms.slice(i, i + 1000));
  const lists = await Promise.all(chunks.map(async c => {
    const r = await fetch(`https://financialmodelingprep.com/stable/batch-quote?symbols=${c.join(',')}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) }).catch(() => null);
    const text = r?.ok ? await r.text().catch(() => '') : '';
    bytes += text.length;
    try { const j = JSON.parse(text); return Array.isArray(j) ? (j as Record<string, unknown>[]) : null; } catch { return null; }
  }));
  if (lists.some(l => l == null)) return null;   // a chunk failed: Polygon this minute rather than a short count
  const rows = lists.flat() as Record<string, unknown>[];
  if (rows.length < syms.length * 0.8) return null;
  let newest = 0;
  const quotes: Px[] = [], live: LiveRow[] = [];
  for (const q of rows) {
    const ts = Number(q.timestamp) || 0;
    if (ts > newest) newest = ts;
    const sym = String(q.symbol), extra = s.info.get(sym);
    const row: LiveRow = { sym, price: Number(q.price) || 0, open: Number(q.open) || 0, high: Number(q.dayHigh) || 0, low: Number(q.dayLow) || 0, volume: Number(q.volume) || 0, prevClose: Number(q.previousClose) || 0, prevVolume: extra?.pv ?? 0, vwap: extra?.vw ?? null };
    quotes.push({ price: row.price, high: row.high, low: row.low, volume: row.volume });
    live.push(row);
  }
  return { quotes, live, dataMs: newest * 1000, source: 'fmp', info: { rows: rows.length, universe: syms.length, calls: chunks.length, fmpBytes: bytes } };
}

/** Polygon's snapshot of every US ticker (15 min delayed on Starter). */
async function fromPolygon(): Promise<Got> {
  const s = await polygonSnap(60_000);
  if (!s) return { error: 'no snapshot', info: {} };
  let newest = 0;
  const quotes: Px[] = [];
  for (const r of s.rows) {
    if (r.updated && r.updated > newest) newest = r.updated;
    const d = r.day ?? {};
    quotes.push({ price: Number(r.lastTrade?.p || r.min?.c || d.c || 0), high: Number(d.h || 0), low: Number(d.l || 0), volume: Number(d.v || 0) });
  }
  return { quotes, live: null, dataMs: newest ? Math.floor(newest / 1e6) : 0, source: 'polygon', info: { rows: s.rows.length } };
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const now = Date.now(), wall = etMinute(now);
  if (wall < PRE || wall > CLOSE + 25) return NextResponse.json({ success: true, skipped: 'outside 7:00-16:25 ET', etMinute: wall });
  if (!isTradingDay(new Date(now))) return NextResponse.json({ success: true, skipped: 'not a trading day' });
  // FMP bills bytes (Ultimate: 150 GB / 30 days): every minute in regular hours, every 5 minutes before the open.
  if (wall < OPEN && wall % 5 !== 0) return NextResponse.json({ success: true, skipped: 'pre-market: every 5 minutes', etMinute: wall });

  const got = (await fromFmp()) ?? (await fromPolygon());
  if ('error' in got) return NextResponse.json({ success: false, skipped: `${got.error} — sample not saved`, ...got.info }, { status: 502 });
  const { quotes, live, source, info } = got;
  const dataMs = got.dataMs || now;
  const m = etMinute(dataMs), date = etDay(dataMs);
  if (date !== etDay(now) || m < PRE || m > CLOSE) return NextResponse.json({ success: true, skipped: 'data outside today 7:00-16:00 ET', dataEt: m, date, source });

  const c = countAt(quotes);
  const dayKey = athiDayKey(date);
  const len = await kv.rpush(dayKey, encodeSample({ m, ...c }));
  if (len === 1) await kv.expire(dayKey, ATHI_DAY_TTL);
  // The day's close: every sample from 15:55 overwrites the date's field, so the last one before 16:00 stands.
  if (m >= CLOSE - 5) await kv.hset(ATHI_DAILY_HASH, { [date]: `${c.h},${c.l}` });
  // The scans' real-time quotes (regular hours only; lib/liveQuotes).
  const liveBytes = live && m >= OPEN ? await writeLiveQuotes(live, dataMs) : null;
  // Ripster Breadth (lib/breadth/ripster): one 10-minute step on each new 10-minute close, from the same live quotes.
  const ripster = live ? await ripsterTick(live, date, m, dataMs).catch(e => ({ error: String(e) })) : null;
  return NextResponse.json({ success: true, source, date, dataEt: m, lagMin: Math.round((now - dataMs) / 60000), athi: c.h, atlo: c.l, traded: c.n, liveBytes, ripster, ...info });
}
