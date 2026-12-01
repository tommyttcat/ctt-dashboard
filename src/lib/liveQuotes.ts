/* lib/liveQuotes.ts — one minute's real-time quotes for the whole US universe, shared by every scan
 * (server only; owner, 1 Dec 2026: "as real-time as I can without blowing the 150 GB").
 *
 * The ATHI tick (api/breadth/athi/tick) pulls FMP batch quotes for ~11,000 traded US tickers once a minute
 * in regular hours and writes them here; the scans read this instead of Polygon's 15-minute-delayed
 * snapshot, so FMP bandwidth does not grow with the number of scans. FMP's quote has no VWAP or yesterday's
 * volume: those come from Polygon's snapshot, refreshed every 15 minutes by the same tick.
 *
 * Stored: KV LIVE_QUOTES_KEY = { at (data time, ms), n, z } where z = base64(gzip(lines)), one line per
 * ticker "SYM,price,open,high,low,volume,prevClose,prevVolume,vwap". Measured 1 Dec 2026: 11,030 rows =
 * 590 KB text, 363 KB stored, 2 ms to unpack. One SET a minute, one GET a scan run; flat in users.
 *
 * readLiveSnapshot() hands the rows back in the shape of Polygon's snapshot ({ ticker, day, prevDay, min,
 * lastTrade, todaysChangePerc, updated }) so a scan swaps its fetch and nothing downstream changes. It returns
 * null when the copy is older than 3 minutes or outside regular hours — the scan then fetches Polygon and
 * keeps its 15-minute timing, exactly as before.
 */

import { gzipSync, gunzipSync } from 'zlib';
import { kv } from '@vercel/kv';

export const LIVE_QUOTES_KEY = 'quotes_live_v1';
const MAX_AGE_MS = 3 * 60_000;

export interface LiveRow { sym: string; price: number; open: number; high: number; low: number; volume: number; prevClose: number; prevVolume: number; vwap: number | null }

const f = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : String(+n.toPrecision(7)));

export function encodeLive(rows: LiveRow[]): string {
  const text = rows.map(r => [r.sym, f(r.price), f(r.open), f(r.high), f(r.low), Math.round(r.volume || 0), f(r.prevClose), Math.round(r.prevVolume || 0), f(r.vwap)].join(',')).join('\n');
  return gzipSync(text, { level: 9 }).toString('base64');
}
export function decodeLive(z: string): LiveRow[] {
  const text = gunzipSync(Buffer.from(z, 'base64')).toString('utf8');
  const out: LiveRow[] = [];
  for (const line of text.split('\n')) {
    const [sym, p, o, h, l, v, pc, pv, vw] = line.split(',');
    if (!sym) continue;
    out.push({ sym, price: +p || 0, open: +o || 0, high: +h || 0, low: +l || 0, volume: +v || 0, prevClose: +pc || 0, prevVolume: +pv || 0, vwap: vw ? +vw : null });
  }
  return out;
}

export async function writeLiveQuotes(rows: LiveRow[], at: number): Promise<number> {
  const z = encodeLive(rows);
  await kv.set(LIVE_QUOTES_KEY, { at, n: rows.length, z }, { ex: 600 });
  return z.length;
}

/** Polygon-snapshot-shaped rows from the shared copy, or null (stale / missing / outside regular hours). */
export async function readLiveSnapshot(now = Date.now()): Promise<{ tickers: Record<string, unknown>[]; at: number } | null> {
  try {
    const v = await kv.get<{ at: number; n: number; z: string }>(LIVE_QUOTES_KEY);
    if (!v?.z || !v.at || now - v.at > MAX_AGE_MS) return null;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(v.at)).map(x => [x.type, x.value]));
    const m = (+p.hour % 24) * 60 + +p.minute;
    if (m < 570 || m > 960) return null;
    return { at: v.at, tickers: decodeLive(v.z).map(r => toSnapshotRow(r, v.at)) };
  } catch {
    return null;
  }
}

export function toSnapshotRow(r: LiveRow, at: number): Record<string, unknown> {
  const chg = r.prevClose > 0 ? r.price - r.prevClose : 0;
  return {
    ticker: r.sym,
    day: { o: r.open, h: r.high, l: r.low, c: r.price, v: r.volume, ...(r.vwap ? { vw: r.vwap } : {}) },
    prevDay: { c: r.prevClose, v: r.prevVolume },
    min: { c: r.price, av: r.volume },
    lastTrade: { p: r.price },
    todaysChange: chg,
    todaysChangePerc: r.prevClose > 0 ? (chg / r.prevClose) * 100 : 0,
    updated: at * 1e6,
  };
}

/** A scan's whole-market snapshot: the shared real-time quotes when fresh (lag 0), else its own Polygon
    fetch (lag 15 — the delay the scans' timing already allows for). */
export async function scanSnapshot<T = Record<string, unknown>>(polygonFetch: () => Promise<T[]>): Promise<{ tickers: T[]; lag: number; live: boolean }> {
  const live = await readLiveSnapshot();
  if (live && live.tickers.length > 3000) return { tickers: live.tickers as T[], lag: 0, live: true };
  return { tickers: await polygonFetch(), lag: 15, live: false };
}
