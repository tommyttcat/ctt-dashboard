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
import { offRound } from '@/lib/chart/smartStop';
import { webullConfigured, webullSnapshot, webullTrade } from '@/lib/webull';
import { capProblem, type TsOrder } from './tsBroker';

type Row = Record<string, unknown>;
export type WbSide = 'BUY' | 'SELL' | 'SHORT';
const r2 = (v: number) => Math.round(v * 100) / 100;
const px = (p: number) => (p >= 1 ? p.toFixed(2) : p.toFixed(4));
const TAG = 'WEBULL · ';
const CLOSED = 'Market closed (8 pm – 4 am ET) — not sent; orders open again at 4:00 am ET';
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
  const all = wbPositions(await get('/trading/assets/positions/list'));
  keepPositions(all);
  const p = all.find(x => x.symbol === sym);
  return { qty: p?.qty ?? 0, avg: p?.avg ?? null };
}
/* The last positions any read saw, in KV (owner, 14 Dec 2026: "just fix it"). A BUY needs the position only to stop it from buying
   more than a short: when Webull refuses the read (its 2-per-2-s limit, shared with every panel read), the buy goes out on this
   instead of waiting 0.6 s per retry. Short, or nothing under a minute old → the full read with retries, as before. */
const POS_KEY = 'wb_positions_v1';
function keepPositions(all: { symbol: string; qty: number }[]) {
  void kv.set(POS_KEY, { at: Date.now(), pos: all.map(p => ({ symbol: p.symbol, qty: p.qty })) }, { ex: 3600 }).catch(() => {});
}
async function wbPositionForBuy(sym: string): Promise<{ qty: number; avg: number | null }> {
  try {
    const all = wbPositions(await get('/trading/assets/positions/list', {}, 0));
    keepPositions(all);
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

async function place(body: Row): Promise<string> {
  const acct = await wbAccount();
  const r = await webullTrade<Row>('POST', '/trading/orders/place', {}, { account_id: acct, ...body }, EQUITY, 8000, RETRY);
  if (!r.ok) throw new Error(wbError(r));
  const orders = (body.new_orders as Row[]) ?? [];
  console.log('[wb/order]', orders.map(o => `${o.symbol} ${o.side} ${o.quantity} ${o.order_type} ${o.limit_price ?? ''}${o.stop_price ?? ''} ${o.combo_type}`).join(' | '), String(r.data?.order_id ?? r.data?.combo_order_id ?? ''));
  return String(r.data?.client_order_id ?? r.data?.client_combo_order_id ?? '');
}
const one = (o: Row) => place({ new_orders: [o] });
const pair = (tp: Row, sl: Row) => place({ client_combo_order_id: cid(), new_orders: [tp, sl] });

export async function wbCancel(id: string): Promise<void> {
  const r = await webullTrade('POST', '/trading/orders/cancel', {}, { account_id: await wbAccount(), client_order_id: id }, {}, 8000, RETRY);
  if (!r.ok) throw new Error(wbError(r));
}
const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
/** Cancels and waits (≤ 4 s) until gone. Open orders may be read 2× / 2 s, so it looks once a second. */
async function cancelAll(list: TsOrder[], sym: string): Promise<void> {
  if (!list.length) return;
  const ids = new Set(list.map(o => o.id));
  await Promise.all(list.map(o => wbCancel(o.id).catch(e => console.error('[wb/cancel]', sym, (e as Error).message.slice(0, 200)))));
  for (const t0 = Date.now(); Date.now() - t0 < 4000;) {
    await wait(1000);
    if (!(await openOrders(sym).catch(() => [] as TsOrder[])).some(o => ids.has(o.id))) return;
  }
}
async function modify(o: TsOrder, p: { limit?: number; stop?: number }): Promise<void> {
  const m: Row = { client_order_id: o.id, quantity: String(o.qty ?? '') };
  if (p.limit) m.limit_price = px(p.limit);
  if (p.stop) m.stop_price = px(p.stop);
  const r = await webullTrade('POST', '/trading/orders/replace', {}, { account_id: await wbAccount(), modify_orders: [m] }, EQUITY, 8000, RETRY);
  if (!r.ok) throw new Error(wbError(r));
  console.log('[wb/move]', o.symbol, p.limit ?? p.stop, o.id);
}
export async function wbReplace(id: string, p: { limit?: number; stop?: number }): Promise<void> {
  const o = (await openOrders()).find(x => x.id === id);
  if (!o) throw new Error('That order is no longer open at Webull');
  await modify(o, p.stop ? { ...p, stop: offRound(r2(p.stop), o.side === 'buy' ? 'short' : 'long') } : p);
}

/** The whole Trade panel, in the TradeStation route's shape. */
export async function wbSnapshot(opts: { orders?: boolean } = {}) {
  // The panel's read never retries (tried 14 Dec 2026: the retries took Webull's 2-per-2-s reads from orders, which then waited 1.4 s);
  // a refused read keeps what is on screen (TradePanel).
  // `orders: false` (Both mode's Webull line, which shows no orders) leaves Webull's open-orders allowance to the hotkeys.
  const [bal, pos, ord] = await Promise.all([get('/trading/assets/balances/get', {}, 0), get('/trading/assets/positions/list', {}, 0), opts.orders === false ? [] : get('/trading/orders/open-orders/list', {}, 0)]);
  if (!tailMem) await acctTail().catch(() => null);
  const b = (bal ?? {}) as Row, usd = ((Array.isArray(b.account_currency_assets) ? b.account_currency_assets : []) as Row[]).find(x => x.currency === 'USD') ?? {};
  const equity = num(b.total_net_liquidation_value), today = num(b.total_day_profit_loss);
  return {
    configured: true, broker: 'webull', env: 'live', paper: false, maxOrderUsd: maxUsd(), acctTail: tailMem,
    account: { equity, lastEquity: equity != null && today != null ? equity - today : null, cash: num(b.total_cash_balance), buyingPower: num(usd.day_buying_power ?? usd.buying_power), status: null, blocked: false },
    positions: (() => { const all = wbPositions(pos); keepPositions(all); return all; })(), orders: wbOrders(ord), fills: [],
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
  await one(wbOrder(sym, act.side, qty, { type, limit: input.limit, stop: input.stop, tif: input.tif === 'gtc' && !input.ext ? 'GTC' : 'DAY', ext: !!input.ext }));
  return `${TAG}${act.side} ${qty} ${sym} sent`;
}

/** A hotkey, a chart click or an SL / TP drag: { symbol, intent, qty, limit, price, stop, at }. Same rules as tsHotkey. */
export async function wbHotkey(b: Row): Promise<{ ok: boolean; message: string }> {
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
    const [ref, pos, working] = await Promise.all([marketClose ? null : lastPrice(sym), intent === 'buy' ? wbPositionForBuy(sym) : wbPosition(sym), intent === 'flatten' ? openOrders(sym) : null]);
    if (!marketClose) {
      if (!(Number.isFinite(last) && last > 0)) return no(`No chart price for ${sym} — not sent`);
      if (!ref) return no(`Couldn't confirm ${sym}'s price with Webull — not sent`);
      if (Math.abs(last - ref) / ref > 0.01) return no(`${sym} chart price ${last.toFixed(2)} ≠ Webull last ${ref.toFixed(2)} — not sent (reload the chart)`);
    }
    const held = pos.qty, long = held > 0;
    const exitSide: OrderSide = long ? 'sell' : 'buy', exitWb: WbSide = long ? 'SELL' : 'BUY';

    if (intent === 'flatten') {
      const open = working ?? [];
      await cancelAll(open, sym);
      const cancelled = open.length ? ` · ${open.length} order${open.length === 1 ? '' : 's'} cancelled` : '';
      const now = await wbPosition(sym), left = Math.abs(now.qty);   // read last: a stop may have filled meanwhile
      if (!left) return { ok: true, message: `No ${sym} position${cancelled}` };
      const side: OrderSide = now.qty > 0 ? 'sell' : 'buy', wb: WbSide = now.qty > 0 ? 'SELL' : 'BUY';
      if (rth) await one(wbOrder(sym, wb, left, { type: 'market', tif: 'DAY' }));
      else await one(wbOrder(sym, wb, left, { type: 'limit', limit: limitFromLast(last, side), tif: 'DAY', ext: true }));
      return { ok: true, message: `${TAG}Flatten ${sym}: ${side} ${left} ${rth ? 'at market' : `@ ${px(limitFromLast(last, side))} ext`}${cancelled}` };
    }

    /* Peel (lib/broker/peel): sell 25 / 50 / 75 % of the position, rounded, then the stop (and take profit) again for the shares
       left at the same price; no stop before → the phone's Smart STP price (b.smartAt). Webull holds the shares for working exits,
       so they are cancelled first: the rest is unprotected for the second between the cancel and the new stop. */
    if (intent === 'peel') {
      const pct = Number(b.pct), q = Math.abs(held);
      if (!(PEEL_PCTS as readonly number[]).includes(pct)) return no('peel 25, 50 or 75 %');
      if (!q) return no(`No ${sym} position`);
      const n = peelQty(q, pct), left = q - n;
      const exits = (await openOrders(sym)).filter(o => o.side === exitSide);
      const sl = exits.find(o => o.type === 'stop' || o.type === 'stop_limit')?.stop ?? null, tp = exits.find(o => o.type === 'limit')?.limit ?? null;
      const smartAt = r2(Number(b.smartAt)), stopAt = sl ?? (smartAt > 0 && (long ? smartAt < last : smartAt > last) ? offRound(smartAt, long ? 'long' : 'short') : null);
      const protect = async (shares: number, at: number | null) => {
        const slO = at != null ? wbOrder(sym, exitWb, shares, { type: 'stop', stop: at, tif: 'GTC' }, tp != null ? 'STOP_LOSS' : 'NORMAL') : null;
        const tpO = tp != null ? wbOrder(sym, exitWb, shares, { type: 'limit', limit: tp, tif: 'GTC' }, slO ? 'STOP_PROFIT' : 'NORMAL') : null;
        if (slO && tpO) await pair(tpO, slO); else if (slO || tpO) await one((slO ?? tpO) as Row);
      };
      await cancelAll(exits, sym);
      const limit = rth ? null : limitFromLast(last, exitSide);
      try {
        await one(wbOrder(sym, exitWb, n, limit != null ? { type: 'limit', limit, tif: 'DAY', ext: true } : { type: 'market', tif: 'DAY' }));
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
      const asked = r2(Number(intent === 'stop' ? b.stop : b.at)), at = exit === 'sl' && asked > 0 && held ? offRound(asked, long ? 'long' : 'short') : asked, name = exit === 'sl' ? 'Stop loss' : 'Take profit';
      if (!(at > 0)) return no('no price');
      if (!held) return no(`No ${sym} position`);
      const smart = b.smart && typeof b.smart === 'object' ? (b.smart as Row) : null;
      if (smart && smart.side !== (long ? 'long' : 'short')) return no(`Your ${sym} position changed — press ⇧P again`);
      const wrong = exit === 'sl' ? (long ? at >= last : at <= last) : (long ? at <= last : at >= last);
      if (wrong) return no(`${name} has to be ${(exit === 'sl') === long ? 'below' : 'above'} the last price (${last.toFixed(2)})`);
      const exits = (await openOrders(sym)).filter(o => o.side === exitSide);
      const had = exits.find(o => o.type === 'stop' || o.type === 'stop_limit')?.stop ?? null;
      if (smart && had != null && (long ? had >= at : had <= at)) return no(`Your ${sym} stop at ${had.toFixed(2)} is already as tight or tighter — left alone`);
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
      await cancelAll(working2, sym);
      /* Re-read the position only when an order was cancelled (a stop may have filled meanwhile). With none, the read above is
         a moment old: a second one inside Webull's 2-reads-per-2-s window was what made the first stop after a buy wait (14 Dec 2026). */
      const left = working2.length ? Math.abs((await wbPosition(sym)).qty) : Math.abs(held);
      if (!left) return no(`The ${sym} position closed while its orders were being replaced`);
      // A take profit + stop loss pair on a position already held: STOP_PROFIT + STOP_LOSS under one combo id, no MASTER (Webull's rule).
      const slO = sl != null ? wbOrder(sym, exitWb, left, { type: 'stop', stop: sl, tif: 'GTC' }, tp != null ? 'STOP_LOSS' : 'NORMAL') : null;
      const tpO = tp != null ? wbOrder(sym, exitWb, left, { type: 'limit', limit: tp, tif: 'GTC' }, sl != null ? 'STOP_PROFIT' : 'NORMAL') : null;
      try {
        if (slO && tpO) await pair(tpO, slO); else await one((slO ?? tpO) as Row);
      } catch (e) {
        return no(`${name} failed: ${(e as Error).message}${exits.length ? ` · your earlier exit order${exits.length > 1 ? 's were' : ' was'} cancelled, so ${sym} has NO exit order now` : ''}`);
      }
      return { ok: true, message: `${TAG}${name} ${left} ${sym} @ ${at.toFixed(2)}${slO && tpO ? ` · paired with ${exit === 'sl' ? `TP ${px(tp as number)}` : `SL ${px(sl as number)}`}` : ''}${rth ? '' : ' · works from the open'}` };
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
    await one(wbOrder(sym, act.side, qty, limit != null ? { type: 'limit', limit, tif: 'DAY', ext: !rth } : { type: 'market', tif: 'DAY' }));
    const word = act.side === 'SHORT' ? 'Sell short' : act.side === 'SELL' ? 'Sell' : held < 0 ? 'Cover' : 'Buy';
    return { ok: true, message: `${TAG}${word} ${qty} ${sym} ${limit != null ? `limit ${px(limit)}${rth ? '' : ' ext'}` : 'at market'}` };
  } catch (e) {
    return no((e as Error).message);
  }
}
