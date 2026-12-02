// lib/broker/smartLog.ts — every smart stop that was placed (practice account), so the rules can be checked later against what
// the price did. One KV RPUSH per stop placed, nothing else. A failed write never affects the order.
import { kv } from '@vercel/kv';

export const SMART_LOG_KEY = 'smart_stops_v1';
/* eslint-disable @typescript-eslint/no-explicit-any -- the page's request body */
export async function logSmartStop(b: any): Promise<void> {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null);
  const s = b.smart ?? {};
  const row = {
    at: Date.now(), sym: String(b.symbol ?? '').toUpperCase().slice(0, 10), side: s.side === 'short' ? 'short' : 'long', stop: n(b.at), last: n(b.price),
    avg: n(s.avg), qty: n(s.qty), tf: String(s.tf ?? '').slice(0, 4), atrs: n(s.atrs), pct: n(s.pct), names: (Array.isArray(s.names) ? s.names : []).slice(0, 8).map((x: unknown) => String(x).slice(0, 30)),
  };
  try { await kv.rpush(SMART_LOG_KEY, JSON.stringify(row)); } catch (e) { console.error('SMART_STOP_LOG', String((e as Error)?.message || e).slice(0, 120)); }
}
