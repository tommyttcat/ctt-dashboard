/* lib/tile/tile.ts — what the CarPlay / Lock Screen tile shows: up to four of the owner's Favorites, price and change today
 * (owner, 30 Dec 2026). Shared by the app's route and the every-minute push. The field names must match TileState.swift. */
import { closeMinutes, isTradingDay } from '../marketCalendar';
import { etClock } from '../chart/indicators';

export const TILE_KEY = 'live_tile_v1', TILE_MAX = 4, TILE_LIFE_MS = 8 * 3600_000;   // Apple ends a tile after 8 hours
export interface Tile { token: string; syms: string[]; sandbox: boolean; at: number }
export interface TileRow { s: string; p: number; c: number | null }
export interface TileState { rows: TileRow[]; at: number }   // at: seconds since 1970

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/, CRYPTO = /^(BTC|ETH|SOL|XRP|DOGE|LTC|AVAX|LINK|ADA)USD$/;
export function cleanSyms(v: unknown): string[] {
  const l = Array.isArray(v) ? v : String(v ?? '').split(',');
  return [...new Set(l.map(x => String(x).trim().toUpperCase()))].filter(x => TICKER.test(x) && !CRYPTO.test(x)).slice(0, TILE_MAX);
}
export function cleanTile(v: unknown, now: number): Tile | null {
  const b = v as { token?: unknown; syms?: unknown; sandbox?: unknown } | null, token = String(b?.token ?? '').toLowerCase(), syms = cleanSyms(b?.syms);
  return /^[0-9a-f]{32,400}$/.test(token) && syms.length ? { token, syms, sandbox: b?.sandbox === true, at: now } : null;
}

/** 'pre' from 7:00, 'rth' to the close, 'after' for the rest of the day, null when there is nothing to send. */
export function tilePhase(now: number): 'pre' | 'rth' | 'after' | null {
  const k = etClock(now);
  if (!isTradingDay(k.date)) return null;
  return k.mins < 420 ? null : k.mins < 570 ? 'pre' : k.mins < closeMinutes(k.date).close ? 'rth' : 'after';
}

type Q = { symbol?: unknown; price?: unknown; previousClose?: unknown; timestamp?: unknown };
/** Before the open the quote's price is yesterday's close, so today's pre-market trade is measured against that. */
export function tileRows(syms: string[], quotes: Q[], ext: Q[] | null, now: number): TileRow[] {
  const today = etClock(now).date, out: TileRow[] = [];
  for (const s of syms) {
    const q = quotes.find(x => x?.symbol === s), last = Number(q?.price), x = ext?.find(e => e?.symbol === s);
    let p = last, base = Number(q?.previousClose);
    if (ext) { const t = Number(x?.timestamp), xp = Number(x?.price); base = last; if (xp > 0 && t > 0 && etClock(t).date === today) p = xp; }
    if (p > 0) out.push({ s, p, c: base > 0 ? Math.round((p / base - 1) * 10_000) / 100 : null });
  }
  return out;
}

export async function tileQuotes(syms: string[], now: number): Promise<TileRow[]> {
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key || !syms.length) return [];
  const get = async (path: string): Promise<Q[] | null> => {
    const r = await fetch(`https://financialmodelingprep.com/stable/${path}?symbols=${syms.join(',')}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    return Array.isArray(j) ? j : null;
  };
  const pre = tilePhase(now) === 'pre', [q, x] = await Promise.all([get('batch-quote'), pre ? get('batch-aftermarket-trade') : null]);
  return q ? tileRows(syms, q, pre ? x ?? [] : null, now) : [];
}

export function tilePayload(state: TileState, end: boolean) {
  return { aps: { timestamp: state.at, event: end ? 'end' : 'update', 'content-state': state, ...(end ? { 'dismissal-date': state.at + 900 } : { 'stale-date': state.at + 300 }) } };
}
