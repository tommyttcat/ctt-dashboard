/* lib/broker/tradestation.ts — TradeStation API v3 for the CTT chart's buy / sell / flatten (server only).
 *
 * Owner, 1 Dec 2026: hotkeys send to TradeStation; buys limit at the ask, sells at the bid, a fixed
 * share count per press. SIM (paper) unless TS_ENV=live is set in the environment — the chart shows
 * which one it is on.
 *
 * Auth: OAuth auth-code flow (signin.tradestation.com, audience https://api.tradestation.com, scopes
 * openid profile offline_access MarketData ReadAccount Trade — confirmed from TradeStation's docs).
 * Access tokens last 20 minutes; the refresh token (KV ts_auth_v1) gets a new one. Env:
 * TS_CLIENT_ID, TS_CLIENT_SECRET (the owner's API key), TS_ENV ('sim' default | 'live').
 *
 * UNVERIFIED until the first SIM orders: the equity order body (TradeAction BUY / SELL / SELLSHORT /
 * BUYTOCOVER, Quantity and prices as strings, TimeInForce { Duration }), the DYP duration for
 * pre / post-market, and the positions / quotes field names. TradeStation's own rendered reference
 * couldn't be read; these follow its options example and widely used v3 clients. Every error the API
 * returns is passed back to the chart word for word, so a wrong field shows up at once.
 */

import { kv } from '@vercel/kv';

const AUTH = 'https://signin.tradestation.com';
const KEY = 'ts_auth_v1';
export const TS_SCOPES = 'openid profile offline_access MarketData ReadAccount Trade';

export const tsEnv = (): 'sim' | 'live' => (process.env.TS_ENV === 'live' ? 'live' : 'sim');
export const tsConfigured = () => !!process.env.TS_CLIENT_ID && !!process.env.TS_CLIENT_SECRET;
const base = () => (tsEnv() === 'live' ? 'https://api.tradestation.com/v3' : 'https://sim-api.tradestation.com/v3');

interface Stored { refresh: string; access?: string; exp?: number; account?: string }
let mem: Stored | null = null;   // per warm function instance: saves a KV read per call

export function authorizeUrl(redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    response_type: 'code', client_id: process.env.TS_CLIENT_ID ?? '', audience: 'https://api.tradestation.com',
    redirect_uri: redirectUri, scope: TS_SCOPES, state,
  });
  return `${AUTH}/authorize?${q}`;
}

async function tokenCall(body: Record<string, string>) {
  const res = await fetch(`${AUTH}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.TS_CLIENT_ID ?? '', client_secret: process.env.TS_CLIENT_SECRET ?? '', ...body }),
    cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`TradeStation sign-in failed: ${j.error_description || j.error || res.status}`);
  return j as { access_token: string; refresh_token?: string; expires_in?: number };
}

/** After the owner signs in: keep the refresh token. */
export async function exchangeCode(code: string, redirectUri: string): Promise<void> {
  const t = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  if (!t.refresh_token) throw new Error('TradeStation sent no refresh token (offline_access scope missing on the API key?)');
  mem = { refresh: t.refresh_token, access: t.access_token, exp: Date.now() + (t.expires_in ?? 1200) * 1000 };
  await kv.set(KEY, { refresh: mem.refresh });
}

export async function disconnect(): Promise<void> { mem = null; await kv.del(KEY); }

async function stored(): Promise<Stored | null> {
  if (mem) return mem;
  const s = await kv.get<Stored>(KEY);
  mem = s?.refresh ? { refresh: s.refresh, account: s.account } : null;
  return mem;
}

async function access(): Promise<string> {
  const s = await stored();
  if (!s) throw new NotConnected();
  if (s.access && s.exp && s.exp > Date.now() + 60_000) return s.access;
  const t = await tokenCall({ grant_type: 'refresh_token', refresh_token: s.refresh });
  s.access = t.access_token; s.exp = Date.now() + (t.expires_in ?? 1200) * 1000;
  if (t.refresh_token && t.refresh_token !== s.refresh) { s.refresh = t.refresh_token; await kv.set(KEY, { refresh: s.refresh, account: s.account }); }   // rotating refresh tokens
  return s.access;
}

export class NotConnected extends Error { constructor() { super('TradeStation is not connected'); } }

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${base()}${path}`, {
    ...init, cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${await access()}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let j: unknown = null;
  try { j = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const o = (j ?? {}) as { Message?: string; Error?: string; message?: string };
    throw new Error(`TradeStation ${res.status}: ${o.Message || o.Error || o.message || text.slice(0, 200)}`);
  }
  return j as T;
}

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

/** The equities account orders go to: the one chosen, else the first Margin / Cash account. */
export async function account(): Promise<string> {
  const s = await stored();
  if (s?.account) return s.account;
  const j = await api<{ Accounts?: { AccountID: string; AccountType?: string }[] }>('/brokerage/accounts');
  const acc = (j.Accounts ?? []).find(a => /margin|cash/i.test(a.AccountType ?? '')) ?? j.Accounts?.[0];
  if (!acc) throw new Error('TradeStation returned no accounts');
  if (s) { s.account = acc.AccountID; await kv.set(KEY, { refresh: s.refresh, account: s.account }); }
  return acc.AccountID;
}

export interface Position { qty: number; avg: number | null; pnl: number | null }
/** Signed position in a symbol (+ long, − short, 0 flat). */
export async function position(sym: string): Promise<Position> {
  const acc = await account();
  const j = await api<{ Positions?: Record<string, unknown>[] }>(`/brokerage/accounts/${encodeURIComponent(acc)}/positions?symbol=${encodeURIComponent(sym)}`);
  const p = (j.Positions ?? []).find(x => String(x.Symbol).toUpperCase() === sym);
  if (!p) return { qty: 0, avg: null, pnl: null };
  const q = Math.abs(num(p.Quantity) ?? 0);
  return { qty: String(p.LongShort).toLowerCase() === 'short' || (num(p.Quantity) ?? 0) < 0 ? -q : q, avg: num(p.AveragePrice), pnl: num(p.UnrealizedProfitLoss) };
}

export async function quote(sym: string): Promise<{ bid: number | null; ask: number | null; last: number | null }> {
  const j = await api<{ Quotes?: Record<string, unknown>[] }>(`/marketdata/quotes/${encodeURIComponent(sym)}`);
  const q = j.Quotes?.[0] ?? {};
  return { bid: num(q.Bid), ask: num(q.Ask), last: num(q.Last) };
}

export type Action = 'BUY' | 'SELL' | 'SELLSHORT' | 'BUYTOCOVER';
const px = (p: number) => (p >= 1 ? p.toFixed(2) : p.toFixed(4));

/** Regular hours (9:30-16:00 ET, weekdays) → DAY; otherwise DYP so pre / post-market orders are accepted. */
function duration(now = new Date()): string {
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const m = et.getHours() * 60 + et.getMinutes(), wd = et.getDay();
  return wd >= 1 && wd <= 5 && m >= 570 && m < 960 ? 'DAY' : 'DYP';
}

export async function placeLimit(sym: string, action: Action, qty: number, limit: number): Promise<{ id: string | null; message: string }> {
  const body = {
    AccountID: await account(), Symbol: sym, Quantity: String(qty), OrderType: 'Limit', LimitPrice: px(limit),
    TradeAction: action, TimeInForce: { Duration: duration() }, Route: 'Intelligent',
  };
  const j = await api<{ Orders?: { OrderID?: string; Message?: string; Error?: string }[]; Errors?: { Message?: string; Error?: string }[] }>('/orderexecution/orders', { method: 'POST', body: JSON.stringify(body) });
  const err = j.Errors?.[0] ?? j.Orders?.find(o => o.Error);
  if (err) throw new Error(`TradeStation: ${err.Message || err.Error}`);
  const o = j.Orders?.[0];
  return { id: o?.OrderID ?? null, message: o?.Message ?? `${action} ${qty} ${sym} @ ${px(limit)}` };
}

/** Cancel this symbol's working orders (before flattening). */
export async function cancelOpen(sym: string): Promise<number> {
  const acc = await account();
  const j = await api<{ Orders?: Record<string, unknown>[] }>(`/brokerage/accounts/${encodeURIComponent(acc)}/orders`);
  const open = (j.Orders ?? []).filter(o => {
    const legSym = (o.Legs as Record<string, unknown>[] | undefined)?.[0]?.Symbol ?? o.Symbol;
    return String(legSym).toUpperCase() === sym && /^(ACK|DON|OPN|REC|PLA|FPR|LAT|UCN)$|open|received|queued/i.test(String(o.Status ?? o.StatusDescription ?? ''));
  });
  for (const o of open) await api(`/orderexecution/orders/${encodeURIComponent(String(o.OrderID))}`, { method: 'DELETE' });
  return open.length;
}

/* ---- what a hotkey does -------------------------------------------------------------------- */

export type Intent = 'buy' | 'sell' | 'flatten';
export interface Plan { action: Action; qty: number; limit: number }

/** The order(s) a key press means, given the position and the quote. Pure, so it is tested.
 *  buy: covers a short first (never flips through flat), else buys — limit at the ask.
 *  sell: sells a long first (never flips), else shorts — limit at the bid.
 *  flatten: the whole position, a marketable limit (bid − 0.1% for a long, ask + 0.1% for a short;
 *  at least 1¢) so it fills in a fast tape. */
export function planOrder(intent: Intent, pos: number, qty: number, q: { bid: number | null; ask: number | null }): Plan | null {
  const { bid, ask } = q;
  if (intent === 'flatten') {
    if (pos > 0 && bid) return { action: 'SELL', qty: pos, limit: bid - Math.max(0.01, bid * 0.001) };
    if (pos < 0 && ask) return { action: 'BUYTOCOVER', qty: -pos, limit: ask + Math.max(0.01, ask * 0.001) };
    return null;
  }
  if (!(qty > 0)) return null;
  if (intent === 'buy') {
    if (!ask) return null;
    return pos < 0 ? { action: 'BUYTOCOVER', qty: Math.min(qty, -pos), limit: ask } : { action: 'BUY', qty, limit: ask };
  }
  if (!bid) return null;
  return pos > 0 ? { action: 'SELL', qty: Math.min(qty, pos), limit: bid } : { action: 'SELLSHORT', qty, limit: bid };
}
