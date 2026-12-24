/* lib/broker/wbBroker.ts — the Trade panel and the chart's hotkeys on WEBULL (owner, 10 Dec 2026: "one tab will be TradeStation and
 * the other Webull so I can trade two brokers at the same time"). Server only. Answers in the same shapes as lib/broker/tsBroker, so
 * the panel and chart don't care which broker a tab is on.
 *
 * Account: WEBULL_TRADE_ACCOUNT_ID if set, else the key's INDIVIDUAL_MARGIN account (owner's pick, 10 Dec 2026).
 * Webull's API has no practice account for this key: EVERYTHING HERE IS REAL MONEY.
 *   - every order that opens or adds to a position must be at or under WEBULL_MAX_ORDER_USD, or TradeStation's TS_MAX_ORDER_USD
 *     when that is not set (owner, 10 Dec 2026: "fix the max orders" — one per-order cap for both brokers by default);
 *   - orders that only reduce a position are never blocked by that cap;
 *   - hotkey prices are held against Webull's own last trade (1%) before anything is sent;
 *   - nothing is sent 8 pm – 4 am ET or on closed days.
 *
 * Field names are Webull's own (their Python SDK + the endpoint reference's schema, read 10 Dec 2026): POST /trading/orders/place
 * { account_id, new_orders: [{ combo_type, client_order_id, symbol, instrument_type: EQUITY, market: US, order_type, quantity,
 * limit_price, stop_price, support_trading_session: CORE | ALL, side: BUY | SELL | SHORT, time_in_force: DAY | GTC, entrust_type: QTY }] }.
 * Cancel and replace work by client_order_id, and only on orders placed through the API (not ones placed in the Webull app).
 * UNVERIFIED until the first real orders: whether a short position's quantity comes back negative; the replace body.
 *
 * Rate limits (Webull): balance, positions, open orders 2 calls / 2 s each; place / replace / cancel 600 / min.
 */

import { kv } from '@vercel/kv';
import { PEEL_PCTS, peelQty } from './peel';
import { randomUUID } from 'crypto';
import { getMarketSession } from '@/lib/indicators/marketScorecard';
import { limitFromLast, toAlpacaOrder, type OrderInput, type OrderSide } from '@/lib/alpaca';
import { offRound, workingStop } from '@/lib/chart/smartStop';
import { webullConfigured, webullSnapshot, webullTrade } from '@/lib/webull';
import { capProblem, type TsOrder } from './tsBroker';

type Row = Record<string, unknown>;
export type WbSide = 'BUY' | 'SELL' | 'SHORT';
const r2 = (v: number) => Math.round(v * 100) / 100;
const px = (p: number) => (p >= 1 ? p.toFixed(2) : p.toFixed(4));
const TAG = 'WEBULL · ';
const CLOSED = 'Market closed — not sent; orders open again at 4:00 am ET on the next trading day';
const num = (v: unknown) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const maxUsd = () => { const n = Number((process.env.WEBULL_MAX_ORDER_USD || process.env.TS_MAX_ORDER_USD || '').replace(/[$,]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
export const wbConfigured = () => webullConfigured();

/* ---- rules (pure, tested in scripts/wbBroker.test.mts) ---------------------------------------------- */

/** What a buy / sell means at Webull given what is held: covering a short is a BUY, opening one is SHORT. Reducing orders may
 *  never flip through flat (same rule as TradeStation). */
export function wbSideFor(side: OrderSide, held: number, qty: number): { side: WbSide; opening: boolean } | { error: string } {
  if (side === 'buy' && held < 0) return qty > -held ? { error: `You are short ${-held}: buy ${-held} or fewer to cover` } : { side: 'BUY', opening: false };
  if (side === 'sell' && held > 0) return qty > held ? { error: `You hold ${held}: sell ${held} or fewer` } : { side: 'SELL', opening: false };
  return { side: side === 'buy' ? 'BUY' : 'SHORT', opening: true };
}

/** A client order id: Webull allows 32 characters, unique per account. */
export const cid = () => randomUUID().replace(/-/g, '');

/** One stock order, as Webull's new_orders entry. `ext` = pre-market and after hours too (support_trading_session ALL). */
export function wbOrder(sym: string, side: WbSide, qty: number, o: { type: TsOrder['type']; limit?: number | null; stop?: number | null; tif: 'DAY' | 'GTC'; ext?: boolean },
  combo: 'NORMAL' | 'STOP_PROFIT' | 'STOP_LOSS' = 'NORMAL', id = cid()): Row {
  const b: Row = {
    combo_type: combo, client_order_id: id, symbol: sym, instrument_type: 'EQUITY', market: 'US',
    order_type: { limit: 'LIMIT', market: 'MARKET', stop: 'STOP_LOSS', stop_limit: 'STOP_LOSS_LIMIT' }[o.type],
    quantity: String(qty), support_trading_session: o.ext ? 'ALL' : 'CORE', side, time_in_force: o.tif, entrust_type: 'QTY',
  };
  if ((o.type === 'limit' || o.type === 'stop_limit') && o.limit) b.limit_price = px(o.limit);
  if ((o.type === 'stop' || o.type === 'stop_limit') && o.stop) b.stop_price = px(o.stop);
  return b;
}

/** Webull's order status → the panel's words; null = finished. Unknown counts as working, so a flatten never leaves one behind. */
export function wbStatus(s: string): string | null {
  const c = s.toUpperCase();
  if (c === 'CANCELLED' || c === 'FILLED' || c === 'FAILED') return null;
  return c === 'PARTIAL_FILLED' ? 'partially_filled' : c === 'PENDING' ? 'new' : 'accepted';
}
const TYPE: Record<string, TsOrder['type']> = { LIMIT: 'limit', MARKET: 'market', STOP_LOSS: 'stop', STOP_LOSS_LIMIT: 'stop_limit', TRAILING_STOP_LOSS: 'stop' };

/** The open-orders answer ({ data: [{ client_combo_order_id?, orders: [...] }] } or a bare array) → the panel's orders. A pair of
 *  exits (take profit + stop loss) comes back as one combo with two orders: each is listed, each cancels by its own id. */
export function wbOrders(raw: unknown): TsOrder[] {
  const rows = (Array.isArray(raw) ? raw : Array.isArray((raw as Row | null)?.data) ? (raw as Row).data as unknown[] : []) as Row[];
  const out: TsOrder[] = [];
  for (const r of rows) {
    const subs = (Array.isArray(r.orders) ? r.orders : [r]) as Row[];
    for (const o of subs) {
      const status = wbStatus(String(o.status ?? r.status ?? ''));
      const id = String(o.client_order_id ?? r.client_order_id ?? ''), symbol = String(o.symbol ?? r.symbol ?? '').toUpperCase();
      if (!status || !id || !symbol) continue;
      const t = String(o.order_type ?? ''), placed = num(o.place_time);
      out.push({
        id, symbol, side: /^buy/i.test(String(o.side ?? '')) ? 'buy' : 'sell',
        qty: num(o.total_quantity ?? o.quantity), filled: num(o.filled_quantity), type: TYPE[t] ?? 'limit',
        limit: num(o.limit_price) || null, stop: num(o.stop_price) || null,
        tif: /^gtc/i.test(String(o.time_in_force ?? '')) ? 'gtc' : 'day', ext: String(o.support_trading_session ?? 'CORE').toUpperCase() !== 'CORE',
        status, at: o.place_time_at ? String(o.place_time_at) : placed ? new Date(placed).toISOString() : null,
      });
    }
  }
  return out;
}

/** Positions → the panel's rows. A short is read from a negative quantity, or a side / position_side field saying SHORT. */
export function wbPositions(raw: unknown) {
  const rows = (Array.isArray(raw) ? raw : Array.isArray((raw as Row | null)?.data) ? (raw as Row).data as unknown[] : []) as Row[];
  return rows.filter(p => String(p.instrument_type ?? 'EQUITY').toUpperCase() === 'EQUITY').map(p => {
    const q0 = num(p.quantity) ?? 0, short = q0 < 0 || /short/i.test(String(p.position_side ?? p.side ?? ''));
    const qty = short ? -Math.abs(q0) : Math.abs(q0), avg = num(p.cost_price), last = num(p.last_price), pl = num(p.unrealized_profit_loss);
    const cost = avg != null ? Math.abs(qty) * avg : null;
    return {
      symbol: String(p.symbol ?? '').toUpperCase(), qty, side: qty < 0 ? 'short' : 'long', avg, last,
      value: last != null ? r2(qty * last) : null, pl, plPct: pl != null && cost ? r2((pl / cost) * 100) : null, dayPl: null as number | null,
    };
  }).filter(p => p.symbol && p.qty);
}

/** Webull's refusal → one line for the panel. */
export function wbError(r: { status: number; data: unknown; text: string }): string {
  const d = (r.data ?? {}) as Row;
  const m = String(d.message ?? d.msg ?? d.error_msg ?? '').trim(), code = String(d.error_code ?? d.code ?? '').trim();
  return m ? `Webull: ${m}${code && !m.includes(code) ? ` (${code})` : ''}` : `Webull refused it (${r.status}${code ? ` ${code}` : ''})`;
}

/* ---- Webull calls ---------------------------------------------------------------------------------- */

const EQUITY = { category: 'US_EQUITY' };
let acctMem: string | null = null;
/** Orders, cancels and the reads an order needs try again on a 429 (every 0.6 s, up to 5 times); the panel's 15-second read does not. */
const RETRY = 5;   // × 0.6 s (lib/webull webullTrade): an order waits at most 3 s for a free read
/** The trading account: WEBULL_TRADE_ACCOUNT_ID, else the key's Individual Margin account. Not secret, but never written to logs. */
/* Kept in KV too (owner, 14 Dec 2026: "webull is still slow"): every fresh server instance used to ask Webull's accounts list first,
   and Webull rate-limits that list hard — after a deploy several instances asked at once and a stop waited 3 s, then was refused
   (09:07:53). Now one lookup ever, shared by an instance's concurrent calls; a fresh instance reads it from KV (one KV read per
   instance start, flat in users). */
const ACCT_KEY = 'wb_trade_acct_v1';
let acctP: Promise<string> | null = null;
export async function wbAccount(): Promise<string> {
  const env = (process.env.WEBULL_TRADE_ACCOUNT_ID || '').trim();
  if (env) return env;
  if (acctMem) return acctMem;
  acctP ??= (async () => {
    const kept = await kv.get<{ id: string; tail: string | null }>(ACCT_KEY).catch(() => null);
    if (kept?.id) { tailMem ??= kept.tail; return (acctMem = kept.id); }
    const id = await lookupAccount();
    await kv.set(ACCT_KEY, { id, tail: tailMem }).catch(() => {});
    return id;
  })().finally(() => { acctP = null; });
  return acctP;
}
async function lookupAccount(): Promise<string> {
  const r = await webullTrade<Row[] | { data?: Row[] }>('GET', '/trading/accounts/list', {}, undefined, {}, 8000, RETRY);
  if (!r.ok) throw new Error(wbError(r));
  const list = (Array.isArray(r.data) ? r.data : (r.data?.data ?? [])) as Row[];
  const pick = list.find(a => String(a.account_class ?? '').toUpperCase() === 'INDIVIDUAL_MARGIN');
  if (!pick?.account_id) throw new Error(`Webull: no Individual Margin account on this key (${list.length} account${list.length === 1 ? '' : 's'} seen)`);
  acctMem = String(pick.account_id);
  tailMem = String(pick.account_number ?? acctMem).slice(-4);   // from the same read: no second accounts call
  return acctMem;
}
let tailMem: string | null = null, tailTried = 0;
/** The last 4 of the account number for the panel; with WEBULL_TRADE_ACCOUNT_ID set it costs one accounts read, at most once a minute. */
const acctTail = async () => {
  const id = await wbAccount();
  if (tailMem) return tailMem;
  if (Date.now() - tailTried < 60_000) return null;
  tailTried = Date.now();
  const r = await webullTrade<Row[]>('GET', '/trading/accounts/list', {}).catch(() => null);
  const row = (Array.isArray(r?.data) ? r!.data : []).find(a => a.account_id === id);
  return row ? (tailMem = String(row.account_number ?? id).slice(-4)) : null;
};

async function get(uri: string, q: Row = {}, retries = RETRY): Promise<unknown> {
  const r = await webullTrade('GET', uri, { account_id: await wbAccount(), ...Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)])) }, undefined, {}, 8000, retries);
  if (!r.ok) throw new Error(wbError(r));
  return r.data;
}
/** Every stock position now (one read, retried on 429): the trade-events stream's starting book. */
export async function wbHeld() { return wbPositions(await get('/trading/assets/positions/list')); }
export async function wbPosition(sym: string): Promise<{ qty: number; avg: number | null }> {
  const began = Date.now(), all = wbPositions(await get('/trading/assets/positions/list'));
  keepPositions(all, began);
  const p = all.find(x => x.symbol === sym);
  return { qty: p?.qty ?? 0, avg: p?.avg ?? null };
}
/* The last positions any read saw, in KV (owner, 14 Dec 2026: "just fix it"). A BUY needs the position only to stop it from buying
   more than a short: when Webull refuses the read (its 2-per-2-s limit, shared with every panel read), the buy goes out on this
   instead of waiting 0.6 s per retry. Short, or nothing under a minute old → the full read with retries, as before. */
const POS_KEY = 'wb_positions_v1';
type Held = ReturnType<typeof wbPositions>;
function keepPositions(pos: Held, at: number) { void kv.set(POS_KEY, { at, pos }, { ex: 3600 }).catch(() => {}); }

/* Stops were slow (owner, 22 Dec 2026: "webull is dragging a little on stops"; 0.8-3.4 s in the logs, buys 0.1-0.2 s). One stop read
   the account twice — the page to work out the price, then this file before sending — on top of the panel's read after the buy, and
   Webull allows 2 reads per 2 s, so the stop sat in 0.6 s retries. Now a stop reuses the read the page made a moment ago:
     - at most FRESH_MS old, or OLD_MS when Webull refuses a new one; otherwise a live read with retries, as before;
     - never from before the last order, and after an entry only once the position shows the new shares (`expect`), so a stop right
       after an add can't cover the old shares alone;
     - only for a LONG: with nothing held Webull refuses a SELL, but a BUY stop on a short that has closed would open a position.
   KV: orders are kept in the same command as positions (mset), so the panel's 15 s reads cost nothing more; plus one write per order,
   move or cancel (the mark) and one read per stop. Owner only. */
const ORD_KEY = 'wb_orders_v1', MARK_KEY = 'wb_order_mark_v1', BAL_KEY = 'wb_balance_v1';
/* 24 Dec 2026 (owner: "webull stops are still slow"; 6 of 21 stops took 0.8-1.5 s): five came right after a buy Webull had REFUSED (buying
   power). Its mark still said "shares on the way", so for a minute no kept read was good enough and each stop queued for live ones. Now a
   refused order puts the mark back as it was. The sixth was a second ⇧P 2 s after the first: a moved stop changes no shares, so it no
   longer marks the position; its new price is laid over the kept order list instead (MOVE_KEY, the moves of the last 10 s). KV: a key more
   in the same mget; one get more per move, two commands more per refused order. */
const MOVE_KEY = 'wb_moves_v1';
type Move = { at: number; id: string; stop?: number; limit?: number };
const FRESH_MS = 2_500, OLD_MS = 8_000, SHARE_MS = 4_000;
type Mark = { at: number; symbol: string; expect: number | null };   // expect: the position once this ENTRY has filled; null for anything else
type Kept = { pos: { at: number; pos: Held } | null; ord: { at: number; orders: TsOrder[] } | null; mark: Mark | null; bal: { at: number; acct: Acct } | null; moves: Move[] };
const mark = (symbol: string, expect: number | null) => kv.set(MARK_KEY, { at: Date.now(), symbol, expect } satisfies Mark, { ex: 3600 }).catch(() => {});
/** The mark for an order about to go, and how to take it back if Webull refuses the order (unless a later order has marked since). */
async function markOrder(symbol: string, expect: number | null): Promise<() => Promise<void>> {
  const mine: Mark = { at: Date.now(), symbol, expect };
  const was = await kv.set(MARK_KEY, mine, { ex: 3600, get: true }).catch(() => null) as unknown;
  return async () => {
    const now = await kv.get<Mark>(MARK_KEY).catch(() => null);
    if (now?.at !== mine.at || now.symbol !== symbol) return;
    const back = was && typeof was === 'object' && 'at' in was ? was as Mark : { at: 0, symbol: '', expect: null };
    await kv.set(MARK_KEY, back, { ex: 3600 }).catch(() => {});
  };
}
const readKept = async (): Promise<Kept> => {
  const [pos, ord, m, bal, mv] = await kv.mget<[Kept['pos'], Kept['ord'], Mark | null, Kept['bal'], Move[] | null]>(POS_KEY, ORD_KEY, MARK_KEY, BAL_KEY, MOVE_KEY).catch(() => [null, null, null, null, null] as const);
  return { pos: pos && Array.isArray(pos.pos) ? pos : null, ord: ord && Array.isArray(ord.orders) ? ord : null, mark: m, bal: bal?.acct ? bal : null, moves: Array.isArray(mv) ? mv : [] };
};
/** Is a read that began at `at` still the truth? Nothing sent since (3 s are left for Webull to list a cancel, move or exit). */
const after = (at: number, m: Mark | null, ms: number) => Date.now() - at <= ms && (!m || at > m.at + (m.expect == null ? 3_000 : 0));
function keptPositions(k: Kept, ms: number): Held | null {
  if (!k.pos || !after(k.pos.at, k.mark, ms)) return null;
  const e = k.mark?.expect;
  if (e != null && Date.now() - k.mark!.at < 60_000) {
    const q = k.pos.pos.find(p => p.symbol === k.mark!.symbol)?.qty ?? 0;
    if (Math.sign(q) !== Math.sign(e) || Math.abs(q) < Math.abs(e)) return null;   // the entry isn't in this read yet
  }
  return k.pos.pos;
}
/** The kept open orders, with any move made since that read (or up to 3 s before it: Webull's list runs behind) laid over them. */
function keptOrders(k: Kept, ms: number): TsOrder[] | null {
  if (!k.ord || !after(k.ord.at, k.mark, ms)) return null;
  const at = k.ord.at, late = k.moves.filter(m => at <= m.at + 3_000);
  return late.length ? k.ord.orders.map(o => late.filter(m => m.id === o.id).reduce((x, m) => ({ ...x, ...(m.stop ? { stop: m.stop } : {}), ...(m.limit ? { limit: m.limit } : {}) }), o)) : k.ord.orders;
}
/** The position and open orders a stop, take profit, flatten or peel needs. `kept`: the position came from an earlier read. `settled`:
    no order of ours is recent enough (5 s) to be missing from it. */
async function bookForExit(sym: string): Promise<{ qty: number; avg: number | null; orders: TsOrder[]; kept: boolean; settled: boolean }> {
  const k = await readKept();
  // A buy still working in the earlier read may have filled since (it would add shares the stop has to cover): then only a live read.
  // The order list must itself be from after the last order: two quick buys can show as one fill and an older, empty list.
  const listed = keptOrders(k, OLD_MS), adding = !listed || listed.some(o => o.symbol === sym && o.side === 'buy');
  const long = (all: Held | null) => { const p = adding ? null : all?.find(x => x.symbol === sym); return p && p.qty > 0 ? p : null; };
  const mine = (l: TsOrder[]) => l.filter(o => o.symbol === sym);
  const position = async () => {
    let p = long(keptPositions(k, FRESH_MS));
    if (p) return { qty: p.qty, avg: p.avg, kept: true };
    try {
      const began = Date.now(), all = wbPositions(await get('/trading/assets/positions/list', {}, 0));
      keepPositions(all, began);
      const x = all.find(y => y.symbol === sym);
      return { qty: x?.qty ?? 0, avg: x?.avg ?? null, kept: false };
    } catch {
      p = long(keptPositions(k, OLD_MS));
      return p ? { qty: p.qty, avg: p.avg, kept: true } : { ...(await wbPosition(sym)), kept: false };
    }
  };
  const orders = async () => {
    const f = keptOrders(k, FRESH_MS);
    if (f) return mine(f);
    try { return mine(wbOrders(await get('/trading/orders/open-orders/list', {}, 0))); }
    catch { const o = keptOrders(k, OLD_MS); return o ? mine(o) : openOrders(sym); }
  };
  const [p, o] = await Promise.all([position(), orders()]);
  const m = k.mark, e = m?.symbol === sym ? m.expect : null;
  const settled = p.kept || !m || Date.now() - m.at > 5_000 || (e != null && Math.sign(p.qty) === Math.sign(e) && Math.abs(p.qty) >= Math.abs(e));
  return { ...p, orders: o, settled };
}
async function wbPositionForBuy(sym: string): Promise<{ qty: number; avg: number | null }> {
  try {
    const began = Date.now(), all = wbPositions(await get('/trading/assets/positions/list', {}, 0));
    keepPositions(all, began);
    const p = all.find(x => x.symbol === sym);
    return { qty: p?.qty ?? 0, avg: p?.avg ?? null };
  } catch {
    const kept = await kv.get<{ at: number; pos: { symbol: string; qty: number }[] }>(POS_KEY).catch(() => null);
    const q = kept && Date.now() - kept.at < 60_000 ? kept.pos.find(x => x.symbol === sym)?.qty ?? 0 : null;
    if (q != null && q >= 0) { console.log('[wb/time] buy', sym, 'position from the last read', `${Math.round((Date.now() - kept!.at) / 1000)} s old`); return { qty: q, avg: null }; }
    return wbPosition(sym);
  }
}
async function openOrders(sym?: string): Promise<TsOrder[]> {
  const list = wbOrders(await get('/trading/orders/open-orders/list'));
  return sym ? list.filter(o => o.symbol === sym) : list;
}
async function lastPrice(sym: string): Promise<number | null> {
  const [q] = await webullSnapshot([sym], 'US_STOCK', { extendedHours: true }).catch(() => []);
  if (!q) return null;
  const s = getMarketSession();
  return (s === 'Open' ? q.price : q.extPrice ?? q.price) || null;
}

/** Webull answered and said no (`status`), as against no answer at all: only a refused order may be sent again. */
class Refused extends Error { constructor(m: string, readonly status: number) { super(m); } }
const wasRefused = (e: unknown) => e instanceof Refused && e.status >= 400 && e.status < 500;
/** `expect`: for an entry (it adds to or opens a position), the position once it has filled. */
async function place(body: Row, expect: number | null = null): Promise<string> {
  const acct = await wbAccount();
  const [r, unmark] = await Promise.all([
    webullTrade<Row>('POST', '/trading/orders/place', {}, { account_id: acct, ...body }, EQUITY, 8000, RETRY),
    markOrder(String((body.new_orders as Row[] | undefined)?.[0]?.symbol ?? ''), expect),
  ]);
  if (!r.ok) {
    if (r.status >= 400 && r.status < 500) await unmark();   // Webull said no: nothing is on its way
    throw new Refused(wbError(r), r.status);
  }
  const orders = (body.new_orders as Row[]) ?? [];
  console.log('[wb/order]', orders.map(o => `${o.symbol} ${o.side} ${o.quantity} ${o.order_type} ${o.limit_price ?? ''}${o.stop_price ?? ''} ${o.combo_type}`).join(' | '), String(r.data?.order_id ?? r.data?.combo_order_id ?? ''));
  return String(r.data?.client_order_id ?? r.data?.client_combo_order_id ?? '');
}
const one = (o: Row, expect: number | null = null) => place({ new_orders: [o] }, expect);
const pair = (tp: Row, sl: Row) => place({ client_combo_order_id: cid(), new_orders: [tp, sl] });

export async function wbCancel(id: string): Promise<void> {
  const acct = await wbAccount();
  const [r] = await Promise.all([webullTrade('POST', '/trading/orders/cancel', {}, { account_id: acct, client_order_id: id }, {}, 8000, RETRY), mark('', null)]);
  if (!r.ok) throw new Error(wbError(r));
}
const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
/** One order's status now; null when Webull won't say. */
async function orderState(id: string): Promise<{ status: string; filled: number } | null> {
  const raw = await get('/trading/orders/get', { client_order_id: id }, 0).catch(() => null) as Row | null;
  const o = ((Array.isArray(raw?.orders) ? raw.orders : raw ? [raw] : []) as Row[]).find(x => x.client_order_id === id);
  return o?.status ? { status: String(o.status).toUpperCase(), filled: num(o.filled_quantity) ?? 0 } : null;
}
/** Cancels and waits (≤ 4 s) until gone. True when Webull confirms every one was cancelled with nothing filled.
 *  Flatten was slow (owner, 22 Dec 2026; 1.4-3.2 s with a stop working, 0.3 s without): this always waited a full second, as open orders
 *  may be read only 2x / 2 s. Now it asks for each order's own status (a separate allowance) from 0.12 s on; if Webull won't answer
 *  that, the open-orders list once a second, as before. */
async function cancelAll(list: TsOrder[], sym: string): Promise<boolean> {
  if (!list.length) return true;
  const left = new Set(list.map(o => o.id));
  let clean = true;
  await Promise.all(list.map(o => wbCancel(o.id).catch(e => console.error('[wb/cancel]', sym, (e as Error).message.slice(0, 200)))));
  const t0 = Date.now();
  for (let i = 0, listAt = t0 + 1000; Date.now() - t0 < 4000; i++) {
    await wait(i ? 250 : 120);
    await Promise.all([...left].map(async id => {
      const st = await orderState(id);
      if (!st || wbStatus(st.status)) return;   // not known, or still working
      left.delete(id);
      if (st.status !== 'CANCELLED' || st.filled) clean = false;
    }));
    if (!left.size) return clean;
    if (Date.now() >= listAt) {
      const open = await openOrders(sym).catch(() => null);
      if (open && !open.some(o => left.has(o.id))) return false;
      listAt = Date.now() + 1000;
    }
  }
  return false;
}
/** Is the position read before the cancel still right after it? Only when one exit covered all of it (Webull holds those shares, so no
 *  other exit could fill), it was cancelled with nothing filled, and no order of ours is still on its way. */
const unchanged = (clean: boolean, gone: TsOrder[], qty: number, settled: boolean) =>
  clean && settled && gone.length === 1 && gone[0].side === (qty > 0 ? 'sell' : 'buy') && !gone[0].filled && (gone[0].qty ?? 0) >= Math.abs(qty) && qty !== 0;
/** A move that was refused or never answered: its price must not be believed, and neither must the kept reads (the stop may have filled). */
async function noMove(id: string, at: number) {
  const was = await kv.get<Move[]>(MOVE_KEY).catch(() => null);
  if (Array.isArray(was)) await kv.set(MOVE_KEY, was.filter(x => !(x.id === id && x.at === at)), { ex: 3600 }).catch(() => {});
  await mark('', null);
}
async function modify(o: TsOrder, p: { limit?: number; stop?: number }): Promise<void> {
  const m: Row = { client_order_id: o.id, quantity: String(o.qty ?? '') };
  if (p.limit) m.limit_price = px(p.limit);
  if (p.stop) m.stop_price = px(p.stop);
  const acct = await wbAccount();
  const at = Date.now(), note = async () => {
    const was = await kv.get<Move[]>(MOVE_KEY).catch(() => null);
    const mv: Move = { at, id: o.id, ...(p.stop ? { stop: Number(px(p.stop)) } : {}), ...(p.limit ? { limit: Number(px(p.limit)) } : {}) };
    await kv.set(MOVE_KEY, [...(Array.isArray(was) ? was : []).filter(x => at - x.at < 10_000), mv], { ex: 3600 }).catch(() => mark('', null));
  };
  const [r] = await Promise.all([
    webullTrade('POST', '/trading/orders/replace', {}, { account_id: acct, modify_orders: [m] }, EQUITY, 8000, RETRY).catch(async e => { await noMove(o.id, at); throw e; }),
    note(),
  ]);
  if (!r.ok) { await noMove(o.id, at); throw new Error(wbError(r)); }
  console.log('[wb/move]', o.symbol, p.limit ?? p.stop, o.id);
}
export async function wbReplace(id: string, p: { limit?: number; stop?: number }): Promise<void> {
  /* A dragged line: the order is known by its id, and only its size and side are needed, which a move never changes. So a read up to
     30 s old will do (a filled or cancelled order is refused by Webull itself). */
  const kept = await kv.get<Kept['ord']>(ORD_KEY).catch(() => null);
  const o = (kept && Date.now() - kept.at < 30_000 ? kept.orders?.find(x => x.id === id && !x.filled) : undefined) ?? (await openOrders()).find(x => x.id === id);
  if (!o) throw new Error('That order is no longer open at Webull');
  await modify(o, p.stop ? { ...p, stop: r2(p.stop) } : p);   // exactly where it was dropped (owner, 24 Dec 2026)
}

/** The whole Trade panel, in the TradeStation route's shape. */
type Acct = { equity: number | null; lastEquity: number | null; cash: number | null; buyingPower: number | null; status: null; blocked: false };
function wbAcct(raw: unknown): Acct {
  const b = (raw ?? {}) as Row, usd = ((Array.isArray(b.account_currency_assets) ? b.account_currency_assets : []) as Row[]).find(x => x.currency === 'USD') ?? {};
  const equity = num(b.total_net_liquidation_value), today = num(b.total_day_profit_loss);
  return { equity, lastEquity: equity != null && today != null ? equity - today : null, cash: num(b.total_cash_balance), buyingPower: num(usd.day_buying_power ?? usd.buying_power), status: null, blocked: false };
}
export async function wbSnapshot(opts: { orders?: boolean; fast?: boolean; live?: boolean } = {}) {
  const began = Date.now();
  if (opts.fast) {
    /* ?fast=1: the page's read just before a stop. Positions and orders only (no balances), from a read made a moment ago when one
       will do (see FRESH_MS above), else live; refused → the kept one up to OLD_MS, else the caller tries again as before. */
    const k = await readKept();
    let pos = keptPositions(k, FRESH_MS), orders = keptOrders(k, FRESH_MS);
    const [lp, lo] = await Promise.all([
      pos ? null : get('/trading/assets/positions/list', {}, 0).then(wbPositions).catch(e => { const o = keptPositions(k, OLD_MS); if (!o) throw e; pos = o; return null; }),
      orders ? null : get('/trading/orders/open-orders/list', {}, 0).then(wbOrders).catch(e => { const o = keptOrders(k, OLD_MS); if (!o) throw e; orders = o; return null; }),
    ]);
    if (lp && lo) void kv.mset({ [POS_KEY]: { at: began, pos: lp }, [ORD_KEY]: { at: began, orders: lo } }).catch(() => {});
    else if (lp) keepPositions(lp, began);
    return {
      configured: true, broker: 'webull', env: 'live', paper: false, maxOrderUsd: maxUsd(), acctTail: tailMem,
      account: { equity: null, lastEquity: null, cash: null, buyingPower: null, status: null, blocked: false },
      positions: lp ?? pos ?? [], orders: lo ?? orders ?? [], fills: [],
    };
  }
  /* The panel's read never retries (tried 14 Dec 2026: the retries took Webull's 2-per-2-s reads from orders, which then waited 1.4 s).
     Each part stands on its own (22 Dec 2026: 35 refused screen reads in 40 min, with 2-3 devices open; one refused part threw away the
     others): a read any device made under SHARE_MS ago is shared, unless `live` (after an order or a fill); a refused part falls back
     to the last good one, up to 20 s old, never from before the last order. Neither → refused, and the page keeps what it shows.
     `ageMs`: how old the oldest part is, so the page can't take it for newer than its own order stream. Balances: 10 s, shown only.
     KV per read: 1 mget + at most 1 mset (was 1 mset). `orders: false` skips the open orders. */
  const k = await readKept(), share = opts.live ? 0 : SHARE_MS;
  const part = async <T>(kept: (ms: number) => T | null, at: number | undefined, uri: string, parse: (v: unknown) => T): Promise<{ v: T; at: number; live: boolean }> => {
    const now = share ? kept(share) : null;
    if (now) return { v: now, at: at!, live: false };
    try { return { v: parse(await get(uri, {}, 0)), at: began, live: true }; }
    catch (e) { const old = kept(20_000); if (!old) throw e; return { v: old, at: at!, live: false }; }
  };
  const account = async (): Promise<{ v: Acct; live: boolean }> => {
    if (k.bal && Date.now() - k.bal.at < 10_000) return { v: k.bal.acct, live: false };
    try { return { v: wbAcct(await get('/trading/assets/balances/get', {}, 0)), live: true }; }
    catch { return { v: k.bal && Date.now() - k.bal.at < 600_000 ? k.bal.acct : wbAcct(null), live: false }; }
  };
  const [bal, pos, ord] = await Promise.all([
    account(),
    part(ms => keptPositions(k, ms), k.pos?.at, '/trading/assets/positions/list', wbPositions),
    opts.orders === false ? null : part(ms => keptOrders(k, ms), k.ord?.at, '/trading/orders/open-orders/list', wbOrders),
  ]);
  const save: Record<string, unknown> = {};
  if (bal.live) save[BAL_KEY] = { at: began, acct: bal.v };
  if (pos.live) save[POS_KEY] = { at: began, pos: pos.v };
  if (ord?.live) save[ORD_KEY] = { at: began, orders: ord.v };
  if (Object.keys(save).length) void kv.mset(save).catch(() => {});
  if (!tailMem) await acctTail().catch(() => null);
  return {
    configured: true, broker: 'webull', env: 'live', paper: false, maxOrderUsd: maxUsd(), acctTail: tailMem,
    account: bal.v, positions: pos.v, orders: ord?.v ?? [], fills: [], ageMs: Math.max(0, began - Math.min(pos.at, ord?.at ?? began)),
  };
}

/** The ticket. */
export async function wbPlace(input: Partial<OrderInput>): Promise<string> {
  const shaped = toAlpacaOrder(input);   // the same checks as every other ticket
  if ('error' in shaped) throw new Error(shaped.error);
  const sym = String(shaped.body.symbol), side = input.side as OrderSide, qty = Number(shaped.body.qty), type = input.type ?? 'market';
  if (getMarketSession() === 'Closed') throw new Error(CLOSED);
  const [pos, last] = await Promise.all([wbPosition(sym), lastPrice(sym)]);
  const act = wbSideFor(side, pos.qty, qty);
  if ('error' in act) throw new Error(act.error);
  const price = type === 'limit' || type === 'stop_limit' ? Number(input.limit) : type === 'stop' ? Number(input.stop) : last;
  const cap = capProblem('live', maxUsd(), act.opening, qty, price);
  if (cap) throw new Error(cap.replace('TS_MAX_ORDER_USD', 'WEBULL_MAX_ORDER_USD (or TS_MAX_ORDER_USD)'));
  const will = pos.qty + (side === 'buy' ? qty : -qty);
  await one(wbOrder(sym, act.side, qty, { type, limit: input.limit, stop: input.stop, tif: input.tif === 'gtc' && !input.ext ? 'GTC' : 'DAY', ext: !!input.ext }), Math.abs(will) > Math.abs(pos.qty) ? will : null);
  return `${TAG}${act.side} ${qty} ${sym} sent`;
}

/** A hotkey, a chart click or an SL / TP drag: { symbol, intent, qty, limit, price, stop, at }. Same rules as tsHotkey. */
export async function wbHotkey(b: Row): Promise<{ ok: boolean; message: string; fixed?: boolean }> {
  const no = (message: string) => ({ ok: false, message });
  const sym = String(b.symbol ?? '').toUpperCase(), intent = String(b.intent);
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) return no('ticker looks wrong');
  if (!['buy', 'sell', 'flatten', 'stop', 'sl', 'tp', 'peel'].includes(intent)) return no('unknown hotkey');
  if (b.smart && intent !== 'sl') return no('a smart stop can only be a stop loss');
  const session = getMarketSession(), rth = session === 'Open';
  if (session === 'Closed' && ['buy', 'sell', 'flatten', 'peel'].includes(intent)) return no(CLOSED);
  try {
    const last = Number(b.price);
    const marketClose = intent === 'flatten' && rth;
    const isExit = intent !== 'buy' && intent !== 'sell';
    const [ref, book, pos0] = await Promise.all([marketClose ? null : lastPrice(sym), isExit ? bookForExit(sym) : null,
      isExit ? null : intent === 'buy' ? wbPositionForBuy(sym) : wbPosition(sym)]);
    const pos = book ?? pos0 ?? { qty: 0, avg: null };
    if (!marketClose) {
      if (!(Number.isFinite(last) && last > 0)) return no(`No chart price for ${sym} — not sent`);
      if (!ref) return no(`Couldn't confirm ${sym}'s price with Webull — not sent`);
      if (Math.abs(last - ref) / ref > 0.01) return no(`${sym} chart price ${last.toFixed(2)} ≠ Webull last ${ref.toFixed(2)} — not sent (reload the chart)`);
    }
    const held = pos.qty, long = held > 0;
    const exitSide: OrderSide = long ? 'sell' : 'buy', exitWb: WbSide = long ? 'SELL' : 'BUY';

    if (intent === 'flatten') {
      const t0 = Date.now(), open = book?.orders ?? [];
      const clean = await cancelAll(open, sym);
      const cancelled = open.length ? ` · ${open.length} order${open.length === 1 ? '' : 's'} cancelled` : '';
      const send = async (qty: number) => {
        const side: OrderSide = qty > 0 ? 'sell' : 'buy', wb: WbSide = qty > 0 ? 'SELL' : 'BUY', n = Math.abs(qty);
        if (rth) await one(wbOrder(sym, wb, n, { type: 'market', tif: 'DAY' }));
        else await one(wbOrder(sym, wb, n, { type: 'limit', limit: limitFromLast(last, side), tif: 'DAY', ext: true }));
        return { ok: true, message: `${TAG}Flatten ${sym}: ${side} ${n} ${rth ? 'at market' : `@ ${px(limitFromLast(last, side))} ext`}${cancelled}` };
      };
      const gone = { ok: true, message: `No ${sym} position${cancelled}` };
      const same = unchanged(clean, open, held, !!book?.settled);
      if (!same) {   // read last: a stop may have filled meanwhile
        if (open.length && !book?.settled) await wait(Math.max(0, 1000 - (Date.now() - t0)));   // an order of ours is still landing: the old pace
        const now = await wbPosition(sym);
        return now.qty ? await send(now.qty) : gone;
      }
      try { return await send(held); } catch (e) {
        if (!wasRefused(e)) throw e;
        // Refused on the quick way (the cancelled stop's shares not free yet, or an order it didn't know of): once more, the long way.
        console.warn('[wb/flatten] again', sym, (e as Error).message.slice(0, 160));
        await wait(600);
        await cancelAll(await openOrders(sym), sym);
        const now = await wbPosition(sym);
        return now.qty ? await send(now.qty) : gone;
      }
    }

    /* Peel (lib/broker/peel): sell 25 / 50 / 75 % of the position, rounded, then the stop (and take profit) again for the shares
       left at the same price; no stop before → the phone's Smart STP price (b.smartAt). Webull holds the shares for working exits,
       so they are cancelled first: the rest is unprotected for the second between the cancel and the new stop. */
    if (intent === 'peel') {
      const pct = Number(b.pct);
      let q = Math.abs(held);
      if (!(PEEL_PCTS as readonly number[]).includes(pct)) return no('peel 25, 50 or 75 %');
      if (!q) return no(`No ${sym} position`);
      let n = peelQty(q, pct), left = q - n;
      const exits = (book?.orders ?? await openOrders(sym)).filter(o => o.side === exitSide);
      const sl = exits.find(o => o.type === 'stop' || o.type === 'stop_limit')?.stop ?? null, tp = exits.find(o => o.type === 'limit')?.limit ?? null;
      const smartAt = r2(Number(b.smartAt)), stopAt = sl ?? (smartAt > 0 && (long ? smartAt < last : smartAt > last) ? offRound(smartAt, long ? 'long' : 'short') : null);
      const protect = async (shares: number, at: number | null) => {
        const slO = at != null ? wbOrder(sym, exitWb, shares, { type: 'stop', stop: at, tif: 'GTC' }, tp != null ? 'STOP_LOSS' : 'NORMAL') : null;
        const tpO = tp != null ? wbOrder(sym, exitWb, shares, { type: 'limit', limit: tp, tif: 'GTC' }, slO ? 'STOP_PROFIT' : 'NORMAL') : null;
        if (slO && tpO) await pair(tpO, slO); else if (slO || tpO) await one((slO ?? tpO) as Row);
      };
      const clean = await cancelAll(exits, sym);
      if (exits.length && !unchanged(clean, exits, held, !!book?.settled)) {   // an exit may have filled meanwhile: count again
        const now = await wbPosition(sym).catch(() => null);   // can't be read: go on with the count from before, so the stop goes back
        if (now) {
          if (!now.qty || now.qty > 0 !== long) return no(`The ${sym} position closed while its orders were being cancelled`);
          q = Math.abs(now.qty); n = peelQty(q, pct); left = q - n;
        }
      }
      const limit = rth ? null : limitFromLast(last, exitSide);
      const sell = () => one(wbOrder(sym, exitWb, n, limit != null ? { type: 'limit', limit, tif: 'DAY', ext: true } : { type: 'market', tif: 'DAY' }));
      try {
        // Refused right after a cancel (the stop's shares not free yet): once more 0.6 s later.
        await sell().catch(async e => { if (!exits.length || !wasRefused(e)) throw e; await wait(600); return sell(); });
      } catch (e) {
        const back = exits.length ? await protect(q, sl).then(() => ' · your stop is back as it was', () => ` · your exit orders were cancelled, so ${sym} has NO stop now`) : '';
        return no(`Peel failed: ${(e as Error).message}${back}`);
      }
      const how = `${long ? 'sold' : 'covered'} ${n} ${sym} ${limit != null ? `@ ${px(limit)} ext` : 'at market'}`;
      if (!left) return { ok: true, message: `${TAG}Peel ${pct}%: ${how} (the whole position)` };
      try { await protect(left, stopAt); } catch (e) { return no(`Peeled: ${how}, but the new stop failed: ${(e as Error).message} · ${left} ${sym} have NO stop now`); }
      return { ok: true, message: `${TAG}Peel ${pct}%: ${how} · ${stopAt != null ? `stop ${left} @ ${px(stopAt)}` : `${left} left, no stop`}${rth ? '' : ' · stop works from the open'}` };
    }

    const exit = intent === 'sl' || intent === 'tp' ? intent : intent === 'stop' && held ? 'sl' : null;
    if (exit) {
      const asked = r2(Number(intent === 'stop' ? b.stop : b.at)); let at = exit === 'sl' && asked > 0 && held && (b.smart || intent === 'stop') ? offRound(asked, long ? 'long' : 'short') : asked; const name = exit === 'sl' ? 'Stop loss' : 'Take profit';
      if (!(at > 0)) return no('no price');
      if (!held) return no(`No ${sym} position`);
      const smart = b.smart && typeof b.smart === 'object' ? (b.smart as Row) : null;
      if (smart && smart.side !== (long ? 'long' : 'short')) return no(`Your ${sym} position changed — press ⇧P again`);
      const exits = (book?.orders ?? await openOrders(sym)).filter(o => o.side === exitSide);
      // A stop on the wrong number of shares: only the shares change on this press (chart/smartStop sharesFirst).
      const { at: had, qty: hadQty } = workingStop(exits, long), fixed = !!smart && had != null && hadQty != null && hadQty !== Math.abs(held);
      if (fixed) at = had;
      const wrong = exit === 'sl' ? (long ? at >= last : at <= last) : (long ? at <= last : at >= last);
      if (wrong) return no(`${name} has to be ${(exit === 'sl') === long ? 'below' : 'above'} the last price (${last.toFixed(2)})`);
      if (smart && !fixed && had != null && (long ? had >= at : had <= at)) return no(`Your ${sym} stop at ${had.toFixed(2)} is already as tight or tighter — left alone`);
      // A lone working stop for the whole position is moved in one call; refused → the cancel + new way below.
      const lone = exit === 'sl' && exits.length === 1 && exits[0].type === 'stop' && exits[0].qty === Math.abs(held) && !exits[0].filled ? exits[0] : null;
      let working2 = exits;
      if (lone) {
        try {
          await modify(lone, { stop: at });
          return { ok: true, message: `${TAG}${name} ${Math.abs(held)} ${sym} @ ${at.toFixed(2)}${rth ? '' : ' · works from the open'}` };
        } catch (e) {
          console.error('[wb/move] refused', sym, (e as Error).message.slice(0, 200));
          working2 = (await openOrders(sym)).filter(o => o.side === exitSide);
        }
      }
      const sl = exit === 'sl' ? at : exits.find(o => o.type === 'stop' || o.type === 'stop_limit')?.stop ?? null;
      const tp = exit === 'tp' ? at : exits.find(o => o.type === 'limit')?.limit ?? null;
      const clean = await cancelAll(working2, sym);
      /* Re-read the position only when an order was cancelled (a stop may have filled meanwhile). With none, the read above is
         a moment old: a second one inside Webull's 2-reads-per-2-s window was what made the first stop after a buy wait (14 Dec 2026). */
      // Also when a move was refused on a position from an earlier read: the stop may have just filled.
      const left = (working2.length && !unchanged(clean, working2, held, !!book?.settled)) || (lone && book?.kept) ? Math.abs((await wbPosition(sym)).qty) : Math.abs(held);
      if (!left) return no(`The ${sym} position closed while its orders were being replaced`);
      // A take profit + stop loss pair on a position already held: STOP_PROFIT + STOP_LOSS under one combo id, no MASTER (Webull's rule).
      const slO = sl != null ? wbOrder(sym, exitWb, left, { type: 'stop', stop: sl, tif: 'GTC' }, tp != null ? 'STOP_LOSS' : 'NORMAL') : null;
      const tpO = tp != null ? wbOrder(sym, exitWb, left, { type: 'limit', limit: tp, tif: 'GTC' }, sl != null ? 'STOP_PROFIT' : 'NORMAL') : null;
      try {
        if (slO && tpO) await pair(tpO, slO); else await one((slO ?? tpO) as Row);
      } catch (e) {
        return no(`${name} failed: ${(e as Error).message}${exits.length ? ` · your earlier exit order${exits.length > 1 ? 's were' : ' was'} cancelled, so ${sym} has NO exit order now` : ''}`);
      }
      return { ok: true, fixed, message: `${TAG}${name} ${left} ${sym} @ ${at.toFixed(2)}${fixed ? ` · shares only (was ${hadQty}), press again to move it` : ''}${slO && tpO ? ` · paired with ${exit === 'sl' ? `TP ${px(tp as number)}` : `SL ${px(sl as number)}`}` : ''}${rth ? '' : ' · works from the open'}` };
    }

    const qty = Number(b.qty);
    if (!Number.isInteger(qty) || qty <= 0) return no('set the hotkey shares first');
    if (intent === 'stop') {
      const raw = r2(Number(b.stop));
      if (!(raw > 0)) return no('no stop price');
      const side: OrderSide = raw > last ? 'buy' : 'sell', at = offRound(raw, side === 'sell' ? 'long' : 'short'), cap = capProblem('live', maxUsd(), true, qty, at);
      if (cap) return no(cap.replace('TS_MAX_ORDER_USD', 'WEBULL_MAX_ORDER_USD (or TS_MAX_ORDER_USD)'));
      await one(wbOrder(sym, side === 'buy' ? 'BUY' : 'SHORT', qty, { type: 'stop', stop: at, tif: 'DAY' }));
      return { ok: true, message: `${TAG}${side === 'buy' ? 'Buy' : 'Sell short'} stop ${qty} ${sym} @ ${at.toFixed(2)}${rth ? '' : ' · works from the open'}` };
    }

    const side = intent as OrderSide, act = wbSideFor(side, held, qty);
    if ('error' in act) return no(act.error);
    const limit = !!b.limit || !rth ? limitFromLast(last, side) : null;
    const cap = capProblem('live', maxUsd(), act.opening, qty, limit ?? last);
    if (cap) return no(cap.replace('TS_MAX_ORDER_USD', 'WEBULL_MAX_ORDER_USD (or TS_MAX_ORDER_USD)'));
    const will = held + (side === 'buy' ? qty : -qty);
    await one(wbOrder(sym, act.side, qty, limit != null ? { type: 'limit', limit, tif: 'DAY', ext: !rth } : { type: 'market', tif: 'DAY' }), Math.abs(will) > Math.abs(held) ? will : null);
    const word = act.side === 'SHORT' ? 'Sell short' : act.side === 'SELL' ? 'Sell' : held < 0 ? 'Cover' : 'Buy';
    return { ok: true, message: `${TAG}${word} ${qty} ${sym} ${limit != null ? `limit ${px(limit)}${rth ? '' : ' ext'}` : 'at market'}` };
  } catch (e) {
    return no((e as Error).message);
  }
}
