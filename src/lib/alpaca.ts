// lib/alpaca.ts — the CTT chart's broker link (owner, 1 Dec 2026): Alpaca's PAPER account (simulated money).
// Keys come from the Vercel env (ALPACA_KEY_ID / ALPACA_SECRET_KEY), set by the owner. ALPACA_BASE_URL
// defaults to the paper endpoint; a live URL is refused here so a stray env value can never trade real money.

export const ALPACA_PAPER = 'https://paper-api.alpaca.markets';

export function alpacaConfig(): { base: string; key: string; secret: string } | null {
  const key = process.env.ALPACA_KEY_ID?.trim();
  const secret = process.env.ALPACA_SECRET_KEY?.trim();
  if (!key || !secret) return null;
  const base = (process.env.ALPACA_BASE_URL?.trim() || ALPACA_PAPER).replace(/\/v2\/?$/, '').replace(/\/$/, '');
  if (base !== ALPACA_PAPER) return null; // paper only
  return { base, key, secret };
}

export async function alpaca<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ ok: boolean; status: number; data: T | { message?: string } }> {
  const c = alpacaConfig();
  if (!c) return { ok: false, status: 503, data: { message: 'Alpaca paper keys are not set' } };
  const r = await fetch(`${c.base}/v2/${path}`, {
    method: init.method ?? 'GET',
    headers: { 'APCA-API-KEY-ID': c.key, 'APCA-API-SECRET-KEY': c.secret, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!r) return { ok: false, status: 504, data: { message: 'Alpaca did not answer' } };
  const text = await r.text();
  let data: unknown = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
  return { ok: r.ok, status: r.status, data: data as T };
}

/** The broker's own last trade for a ticker (Alpaca market data, IEX feed — included with the paper account): the
 *  check every hotkey price is held against (owner, 2 Dec 2026: a SOXL buy went in at a stale 44.7x while the chart
 *  read 41.61). null when Alpaca has nothing. */
export async function alpacaLastTrade(sym: string): Promise<{ p: number; t: number } | null> {
  const c = alpacaConfig();
  if (!c) return null;
  const r = await fetch(`https://data.alpaca.markets/v2/stocks/${encodeURIComponent(sym)}/trades/latest?feed=iex`, {
    headers: { 'APCA-API-KEY-ID': c.key, 'APCA-API-SECRET-KEY': c.secret }, cache: 'no-store', signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!r?.ok) return null;
  const j = await r.json().catch(() => null) as { trade?: { p?: number; t?: string } } | null;
  const p = Number(j?.trade?.p), t = Date.parse(j?.trade?.t ?? '');
  return Number.isFinite(p) && p > 0 ? { p, t: Number.isFinite(t) ? t : 0 } : null;
}

const DONE = ['canceled', 'filled', 'expired', 'replaced', 'rejected', 'done_for_day'];
/** Waits (≤ ~5 s) until every order id has left Alpaca's working states — it cancels asynchronously and keeps the
 *  shares held until then (2 Dec 2026: closes refused "insufficient qty"). */
export async function alpacaSettled(ids: string[]): Promise<void> {
  let left = ids;
  for (let i = 0; left.length && i < 20; i++) {
    await new Promise(res => setTimeout(res, 250));
    const st = await Promise.all(left.map(id => alpaca<{ status?: string }>(`orders/${id}`)));
    left = left.filter((_, k) => st[k].ok && !DONE.includes(String((st[k].data as { status?: string })?.status)));
  }
}

export type OrderSide = 'buy' | 'sell';

/** A marketable limit from the last price (owner, 1 Dec 2026): buys at last + offset, sells at last − offset, never under 1¢.
 *  Buys 0.2% ($50 → 10¢; owner, 15 Dec 2026: a SOXS buy at +0.05% / 3¢ sat unfilled on Webull while SOXS jumped 37¢ in a
 *  minute); sells stay 0.05% ($50 → 3¢). */
export function limitFromLast(last: number, side: OrderSide): number {
  const off = Math.max(0.01, Math.round(last * (side === 'buy' ? 0.002 : 0.0005) * 100) / 100);
  return Math.round((side === 'buy' ? last + off : last - off) * 100) / 100;
}
export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit';

export interface OrderInput {
  symbol: string; side: OrderSide; qty: number; type: OrderType;
  limit?: number; stop?: number; tif?: 'day' | 'gtc'; ext?: boolean;
}

const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const px = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null);

/** Validate a ticket from the page and shape it for Alpaca's POST /v2/orders. Returns an error string when it
 *  can't be sent. Extended hours: Alpaca takes only a DAY limit order there, so anything else is refused. */
export function toAlpacaOrder(o: Partial<OrderInput>): { body: Record<string, unknown> } | { error: string } {
  const symbol = String(o.symbol ?? '').trim().toUpperCase();
  if (!SYM.test(symbol)) return { error: 'ticker looks wrong' };
  if (o.side !== 'buy' && o.side !== 'sell') return { error: 'side must be buy or sell' };
  const qty = Number(o.qty);
  if (!Number.isInteger(qty) || qty <= 0 || qty > 100000) return { error: 'quantity must be a whole number of shares' };
  const type = o.type ?? 'market';
  if (!['market', 'limit', 'stop', 'stop_limit'].includes(type)) return { error: 'order type looks wrong' };
  const limit = px(o.limit), stop = px(o.stop);
  if ((type === 'limit' || type === 'stop_limit') && limit == null) return { error: 'limit price needed' };
  if ((type === 'stop' || type === 'stop_limit') && stop == null) return { error: 'stop price needed' };
  const tif = o.tif === 'gtc' ? 'gtc' : 'day';
  const ext = !!o.ext;
  if (ext && (type !== 'limit' || tif !== 'day')) return { error: 'extended hours takes a DAY limit order only' };
  const body: Record<string, unknown> = { symbol, side: o.side, qty: String(qty), type, time_in_force: tif };
  if (limit != null && (type === 'limit' || type === 'stop_limit')) body.limit_price = String(limit);
  if (stop != null && (type === 'stop' || type === 'stop_limit')) body.stop_price = String(stop);
  if (ext) body.extended_hours = true;
  return { body };
}
