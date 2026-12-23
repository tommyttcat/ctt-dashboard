/* lib/broker/tradestation.ts — TradeStation API v3: sign-in, account, position and quote (server only). The orders are in
 * lib/broker/tsBroker.
 *
 * SIM (practice) unless TS_ENV=live. Auth: OAuth auth-code flow (signin.tradestation.com, audience
 * https://api.tradestation.com). The owner signs in on TradeStation's page; it returns to http://localhost:31022, which its
 * keys allow by default, and the owner pastes that address into the chart (api/admin/broker/ts/connect). Access tokens last
 * 20 minutes; the refresh token (KV ts_auth_v1) gets a new one. Env: TS_CLIENT_ID, TS_CLIENT_SECRET, TS_ENV,
 * TS_MAX_ORDER_USD (live only). */

import { kv } from '@vercel/kv';

const AUTH = 'https://signin.tradestation.com';
const KEY = 'ts_auth_v1';
export const TS_SCOPES = 'openid profile offline_access MarketData ReadAccount Trade Matrix';   // Matrix = the order book; the owner's key has it (22 Dec 2026)

export const tsEnv = (): 'sim' | 'live' => (process.env.TS_ENV === 'live' ? 'live' : 'sim');
export const tsConfigured = () => !!process.env.TS_CLIENT_ID && !!process.env.TS_CLIENT_SECRET;
const base = () => (tsEnv() === 'live' ? 'https://api.tradestation.com/v3' : 'https://sim-api.tradestation.com/v3');

/** Where TradeStation sends the browser after sign-in (no page lives there). */
export const TS_REDIRECT = 'http://localhost:31022';
type Env = 'sim' | 'live';
// Practice and live have different account numbers, so each is kept apart.
interface Stored { refresh: string; access?: string; exp?: number; accounts?: Partial<Record<Env, string>> }
let mem: Stored | null = null;   // per warm function instance: saves a KV read per call

/** `options` also asks for the option chain (403 "Missing required scope" without it, 23 Dec 2026). Only the check page asks, so a refusal
    can't break the normal sign-in. TapeDeck reads options and has no code to trade them. */
export function authorizeUrl(redirectUri: string, state: string, options = false): string {
  const q = new URLSearchParams({
    response_type: 'code', client_id: process.env.TS_CLIENT_ID ?? '', audience: 'https://api.tradestation.com',
    redirect_uri: redirectUri, scope: options ? `${TS_SCOPES} OptionSpreads` : TS_SCOPES, state,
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

/** Read the saved sign-in again (another instance may hold an older one). */
export function forgetMemory(): void { mem = null; }

export async function disconnect(): Promise<void> { mem = null; await kv.del(KEY); }

async function stored(): Promise<Stored | null> {
  if (mem) return mem;
  const s = await kv.get<Stored>(KEY);
  mem = s?.refresh ? { refresh: s.refresh, accounts: s.accounts, access: s.access, exp: s.exp } : null;
  return mem;
}

let signing: Promise<string> | null = null;   // several reads at once on a fresh instance: one sign-in
async function access(): Promise<string> {
  const s = await stored();
  if (!s) throw new NotConnected();
  if (s.access && s.exp && s.exp > Date.now() + 60_000) return s.access;
  signing ??= signIn(s).finally(() => { signing = null; });
  return signing;
}
async function signIn(s: Stored): Promise<string> {
  // The owner may have signed in again on another instance: take that one, or this would write the old sign-in back over it.
  const cur = await kv.get<Stored>(KEY).catch(() => null);
  if (cur?.refresh && cur.refresh !== s.refresh) {
    s.refresh = cur.refresh; s.accounts = cur.accounts ?? s.accounts; s.access = cur.access; s.exp = cur.exp;
    if (s.access && s.exp && s.exp > Date.now() + 60_000) return s.access;
  }
  const t = await tokenCall({ grant_type: 'refresh_token', refresh_token: s.refresh });
  s.access = t.access_token; s.exp = Date.now() + (t.expires_in ?? 1200) * 1000;
  if (t.refresh_token) s.refresh = t.refresh_token;   // rotating refresh tokens
  // The 20-minute token is kept beside the refresh token, so a fresh server instance doesn't sign in again before an order (3 Dec 2026).
  await kv.set(KEY, { refresh: s.refresh, accounts: s.accounts, access: s.access, exp: s.exp }).catch(e => { if (t.refresh_token) throw e; });
  return s.access;
}

export class NotConnected extends Error { constructor() { super('TradeStation is not connected'); } }

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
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

/** A streaming read (never an order): the open response, or an error. */
export async function openStream(path: string, signal: AbortSignal): Promise<Response> {
  const res = await fetch(`${base()}${path}`, { cache: 'no-store', signal, headers: { Authorization: `Bearer ${await access()}`, Accept: 'application/vnd.tradestation.streams.v2+json' } });
  if (!res.ok || !res.body) throw new Error(`TradeStation ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
  return res;
}

export const num = (v: unknown) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

/** The equities account orders go to: the one chosen, else the first Margin / Cash account. */
export async function account(): Promise<string> {
  const s = await stored();
  const env = tsEnv(), known = s?.accounts?.[env];
  if (known) return known;
  const j = await api<{ Accounts?: { AccountID: string; AccountType?: string }[] }>('/brokerage/accounts');
  const acc = (j.Accounts ?? []).find(a => /margin|cash/i.test(a.AccountType ?? '')) ?? j.Accounts?.[0];
  if (!acc) throw new Error('TradeStation returned no accounts');
  if (s) { s.accounts = { ...s.accounts, [env]: acc.AccountID }; await kv.set(KEY, { refresh: s.refresh, accounts: s.accounts, access: s.access, exp: s.exp }); }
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
