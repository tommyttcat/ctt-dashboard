/* lib/broker/tsBroker.ts — the Trade panel and the chart's hotkeys on TradeStation (owner, 2 Dec 2026). Server only.
 *
 * Used instead of Alpaca once TS_CLIENT_ID / TS_CLIENT_SECRET are set. Practice account (SIM) unless TS_ENV=live.
 * Answers in the same shapes as the Alpaca routes, so the panel and chart don't care which broker it is.
 *
 * LIVE IS REAL MONEY:
 *   - every order that opens or adds to a position needs TS_MAX_ORDER_USD set and must be at or under it;
 *   - orders that only reduce a position are never blocked by that cap;
 *   - hotkey prices are held against TradeStation's own last trade (1%) before anything is sent;
 *   - nothing is sent 8 pm – 4 am ET or on closed days.
 *
 * UNVERIFIED until the first SIM orders: TradeStation's endpoint reference could not be read (2 Dec 2026), so the field
 * names follow widely used v3 clients. TradeStation's own error text is passed through, so a wrong field shows at once.
 */

import { kv } from '@vercel/kv';
import { PEEL_PCTS, peelQty } from './peel';
import { getMarketSession } from '@/lib/indicators/marketScorecard';
import { limitFromLast, toAlpacaOrder, type OrderInput, type OrderSide } from '@/lib/alpaca';
import { offRound } from '@/lib/chart/smartStop';
import { account, api, NotConnected, num, position, quote, tsEnv, type Action } from './tradestation';

export type TsOrder = { id: string; symbol: string; side: OrderSide; qty: number | null; filled: number | null; type: 'limit' | 'market' | 'stop' | 'stop_limit'; limit: number | null; stop: number | null; tif: string; ext: boolean; status: string; at: string | null };
type Row = Record<string, unknown>;
const acct = async () => encodeURIComponent(await account());
const r2 = (v: number) => Math.round(v * 100) / 100;
const px = (p: number) => (p >= 1 ? p.toFixed(2) : p.toFixed(4));
const tag = () => (tsEnv() === 'live' ? 'LIVE · ' : 'SIM · ');

/* ---- rules (pure, tested in scripts/broker.test.mts) ------------------------------------------------ */

/** What a buy / sell means at TradeStation given what is held. Reducing orders may never flip through flat. */
export function actionFor(side: OrderSide, held: number, qty: number): { action: Action; opening: boolean } | { error: string } {
  if (side === 'buy' && held < 0) return qty > -held ? { error: `You are short ${-held}: buy ${-held} or fewer to cover` } : { action: 'BUYTOCOVER', opening: false };
  if (side === 'sell' && held > 0) return qty > held ? { error: `You hold ${held}: sell ${held} or fewer` } : { action: 'SELL', opening: false };
  return { action: side === 'buy' ? 'BUY' : 'SELLSHORT', opening: true };
}

/** The live cap: null = allowed. */
export function capProblem(env: 'sim' | 'live', maxUsd: number | null, opening: boolean, qty: number, price: number | null): string | null {
  if (env !== 'live' || !opening) return null;
  if (!maxUsd || !(maxUsd > 0)) return 'Live orders are off until TS_MAX_ORDER_USD is set';
  if (!price || !(price > 0)) return 'No price to check against your order limit — not sent';
  const usd = qty * price;
  return usd > maxUsd ? `$${Math.round(usd).toLocaleString('en-US')} is over your $${maxUsd.toLocaleString('en-US')} order limit — not sent` : null;
}
const maxUsd = () => { const n = Number((process.env.TS_MAX_ORDER_USD || '').replace(/[$,]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };

/** TradeStation's status codes → the words the panel and chart already use; null = finished. A code not on the finished
 *  list counts as working, so a flatten never leaves an order behind because its code was unfamiliar. */
const FINISHED = new Set(['FLL', 'FLP', 'OUT', 'EXP', 'REJ', 'UCH', 'BRO', 'BRF', 'CAN', 'TSC', 'RJR', 'RJC', 'DOA', 'SCN']);
export function statusOf(code: string): string | null {
  const c = code.toUpperCase();
  if (FINISHED.has(c)) return null;
  if (c === 'UCN' || c === 'CSN' || c === 'COR') return 'pending_cancel';
  return c === 'FPR' ? 'partially_filled' : c === 'ACK' || c === 'DON' ? 'new' : 'accepted';
}
const TYPE: Record<string, TsOrder['type']> = { Limit: 'limit', Market: 'market', StopMarket: 'stop', StopLimit: 'stop_limit' };
export function toOrder(o: Row): TsOrder | null {
  const leg = (Array.isArray(o.Legs) ? o.Legs[0] : null) as Row | null;
  const status = statusOf(String(o.Status ?? '')), symbol = String(leg?.Symbol ?? o.Symbol ?? '').toUpperCase();
  if (!status || !symbol || !o.OrderID) return null;
  const dur = String(o.Duration ?? 'DAY').toUpperCase();
  return {
    id: String(o.OrderID), symbol, side: /^buy/i.test(String(leg?.BuyOrSell ?? '')) ? 'buy' : 'sell',
    qty: num(leg?.QuantityOrdered), filled: num(leg?.ExecQuantity), type: TYPE[String(o.OrderType)] ?? 'limit',
    limit: num(o.LimitPrice) || null, stop: num(o.StopPrice) || null,
    tif: dur.startsWith('G') ? 'gtc' : 'day', ext: dur === 'DYP' || dur === 'GCP', status, at: o.OpenedDateTime ? String(o.OpenedDateTime) : null,
  };
}

/** One order's body. */
export function orderBody(acctId: string, sym: string, action: Action, qty: number, o: { type: TsOrder['type']; limit?: number | null; stop?: number | null; duration: 'DAY' | 'DYP' | 'GTC' }): Row {
  const b: Row = { AccountID: acctId, Symbol: sym, Quantity: String(qty), OrderType: { limit: 'Limit', market: 'Market', stop: 'StopMarket', stop_limit: 'StopLimit' }[o.type], TradeAction: action, TimeInForce: { Duration: o.duration }, Route: 'Intelligent' };
  if ((o.type === 'limit' || o.type === 'stop_limit') && o.limit) b.LimitPrice = px(o.limit);
  if ((o.type === 'stop' || o.type === 'stop_limit') && o.stop) b.StopPrice = px(o.stop);
  return b;
}

/** Keeps every point of the last 8 days and one (the last) per day before that. */
export function thinHistory(points: [number, number][], now: number): [number, number][] {
  const cut = now - 8 * 86_400_000, day = (t: number) => Math.floor((t - 5 * 3_600_000) / 86_400_000);
  return points.filter(([t], i) => t >= cut || i === points.length - 1 || day(points[i + 1][0]) !== day(t));
}

/* ---- reading -------------------------------------------------------------------------------------- */

async function openOrders(sym?: string): Promise<TsOrder[]> {
  return workingOf((await api<{ Orders?: Row[] }>(`/brokerage/accounts/${await acct()}/orders`)).Orders ?? [], sym);
}
/** Shares held, or — when TradeStation's positions list hasn't posted a fresh buy yet — the shares that buy filled (owner, 10 Dec
 *  2026: a stop pressed right after a fill was refused "No SOXL position"). Stops and take-profits only: never an entry or flatten. */
async function heldOrFilled(sym: string, posted: number): Promise<{ qty: number; fromFill: boolean }> {
  if (posted) return { qty: posted, fromFill: false };
  const raw = (await api<{ Orders?: Row[] }>(`/brokerage/accounts/${await acct()}/orders`)).Orders ?? [];
  const f = pendingLongs(raw, new Set(), Date.now()).find(x => x.symbol === sym);
  return f ? { qty: f.qty, fromFill: true } : { qty: 0, fromFill: false };
}
/** Fills in the last 60 s, for the panel to take an exit off a position TradeStation's positions list hasn't updated yet
 *  (lib/broker/exitLag). Buy and buy-to-cover → buy; sell and sell short → sell. */
export function recentFills(raw: Row[], now: number, windowMs = LAG_MS) {
  const out: { id: string; symbol: string; side: 'buy' | 'sell'; qty: number; at: number }[] = [];
  for (const o of raw) {
    const st = String(o.Status ?? '').toUpperCase();
    if (st !== 'FLL' && st !== 'FLP') continue;
    const leg = (Array.isArray(o.Legs) ? o.Legs[0] : null) as Row | null;
    const symbol = String(leg?.Symbol ?? o.Symbol ?? '').toUpperCase(), qty = num(leg?.ExecQuantity) ?? 0, at = Date.parse(String(o.ClosedDateTime ?? ''));
    if (!symbol || !(qty > 0) || !Number.isFinite(at) || now - at > windowMs || !o.OrderID) continue;
    out.push({ id: String(o.OrderID), symbol, side: /^buy/i.test(String(leg?.BuyOrSell ?? '')) ? 'buy' : 'sell', qty, at });
  }
  return out;
}
const workingOf = (raw: Row[], sym?: string) => raw.map(toOrder).filter((o): o is TsOrder => !!o && (!sym || o.symbol === sym));

/** TradeStation's positions list can trail a fill by 10 s or more while its order list shows the fill at once (owner, 9 Dec 2026:
 *  "still slow after the fill"). A long opened from flat in the last 60 s that the positions list doesn't have yet is shown from
 *  the fills themselves (pending) until the list catches up. Longs from flat only: buys after the ticker's last sell, nothing
 *  held, so it can't invent a short or hide an exit. Display only: the order paths still read TradeStation's own positions. */
export type PendingPos = { symbol: string; qty: number; avg: number; ageMs: number };
export const LAG_MS = 60_000;
export function pendingLongs(raw: Row[], held: Set<string>, now: number, windowMs = LAG_MS): PendingPos[] {
  const by = new Map<string, { buys: { q: number; p: number; t: number }[]; lastSell: number }>();
  for (const o of raw) {
    const st = String(o.Status ?? '').toUpperCase();
    if (st !== 'FLL' && st !== 'FLP') continue;
    const leg = (Array.isArray(o.Legs) ? o.Legs[0] : null) as Row | null;
    const sym = String(leg?.Symbol ?? o.Symbol ?? '').toUpperCase(), q = num(leg?.ExecQuantity) ?? 0, t = Date.parse(String(o.ClosedDateTime ?? ''));
    if (!sym || !(q > 0) || !Number.isFinite(t)) continue;
    const e = by.get(sym) ?? { buys: [], lastSell: 0 };
    const act = String(leg?.BuyOrSell ?? '');
    if (/^buy$/i.test(act)) e.buys.push({ q, p: num(o.FilledPrice) ?? num(leg?.ExecutionPrice) ?? 0, t });
    else e.lastSell = Math.max(e.lastSell, t);   // sell, sell short, buy to cover: not a fresh long
    by.set(sym, e);
  }
  const out: PendingPos[] = [];
  for (const [sym, e] of by) {
    if (held.has(sym)) continue;
    const fresh = e.buys.filter(b => b.t > e.lastSell && now - b.t <= windowMs && b.p > 0);
    // Every buy since the last sell must be fresh: an older one means the list should already hold it, so don't guess.
    if (!fresh.length || e.buys.some(b => b.t > e.lastSell && now - b.t > windowMs)) continue;
    const qty = fresh.reduce((a, b) => a + b.q, 0), avg = fresh.reduce((a, b) => a + b.q * b.p, 0) / qty;
    out.push({ symbol: sym, qty, avg: Math.round(avg * 10000) / 10000, ageMs: now - Math.max(...fresh.map(b => b.t)) });
  }
  return out;
}

let bod: { day: string; acct: string; equity: number } | null = null;   // the day's opening equity, per warm function
async function openingEquity(a: string): Promise<number | null> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(Date.now());
  if (bod?.day === day && bod.acct === a) return bod.equity;
  const j = await api<{ BODBalances?: Row[] }>(`/brokerage/accounts/${a}/bodbalances`).catch(() => null);
  const b = j?.BODBalances?.[0], e = num((b?.BalanceDetail as Row | undefined)?.Equity ?? b?.Equity);
  if (e) bod = { day, acct: a, equity: e };
  return e;
}

/** The whole Trade panel, in the Alpaca route's shape. */
export async function tsSnapshot() {
  const a = await acct(), env = tsEnv(), began = Date.now();
  const [bal, pos, ordRaw, open] = await Promise.all([
    api<{ Balances?: Row[]; Errors?: Row[] }>(`/brokerage/accounts/${a}/balances`),
    api<{ Positions?: Row[] }>(`/brokerage/accounts/${a}/positions`), api<{ Orders?: Row[] }>(`/brokerage/accounts/${a}/orders`).then(j => j.Orders ?? []), openingEquity(a),
  ]);
  const orders = workingOf(ordRaw);
  const b = bal.Balances?.[0] ?? {}, equity = num(b.Equity), today = num(b.TodaysProfitLoss);
  if (equity) await recordEquity(a, equity).catch(() => { /* the chart only */ });
  const held = (pos.Positions ?? []).map(p => {
    const q = Math.abs(num(p.Quantity) ?? 0), qty = /short/i.test(String(p.LongShort)) ? -q : q;
    return { symbol: String(p.Symbol ?? '').toUpperCase(), qty, side: qty < 0 ? 'short' : 'long', avg: num(p.AveragePrice), last: num(p.Last), value: num(p.MarketValue), pl: num(p.UnrealizedProfitLoss), plPct: num(p.UnrealizedProfitLossPercent), dayPl: num(p.TodaysProfitLoss) };
  }).filter(p => p.symbol && p.qty);
  const pending = pendingLongs(ordRaw, new Set(held.map(p => p.symbol)), Date.now());
  for (const p of pending) console.log('[ts/lag]', p.symbol, p.qty, `filled ${Math.round(p.ageMs / 100) / 10}s ago, not in TradeStation's positions yet`);
  const fills = recentFills(ordRaw, Date.now());
  /* Buys filled today (ET), for the chart's "Day +$X · N buys" line (owner, 21 Dec 2026: overtrading on chop days). TradeStation's
     orders list already holds today's filled orders, so this costs no extra call. */
  const etDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ms), today0 = etDay(Date.now());
  const buysToday = ordRaw.filter(o => {
    const leg = (Array.isArray(o.Legs) ? o.Legs[0] : null) as Row | null, at = Date.parse(String(o.ClosedDateTime ?? ''));
    return String(o.Status ?? '').toUpperCase() === 'FLL' && /^buy/i.test(String(leg?.BuyOrSell ?? '')) && Number.isFinite(at) && etDay(at) === today0;
  }).length;
  // Evidence for the exit lag (10 Dec 2026): an exit fill while the list still shows the ticker, and orders stuck cancelling.
  for (const f of fills) { const h = held.find(p => p.symbol === f.symbol); if (h && (h.qty > 0) === (f.side === 'sell')) console.log('[ts/lag] exit', f.symbol, f.side, f.qty, `filled ${Math.round((Date.now() - f.at) / 100) / 10}s ago; positions show ${h.qty}`); }
  for (const o of orders) if (o.status === 'pending_cancel') console.log('[ts/lag] cancelling', o.symbol, o.id, o.type);
  if (Date.now() - began > 1500) console.log('[ts/time] snapshot', `${Date.now() - began} ms`);
  return {
    configured: true, broker: 'tradestation', env, paper: env === 'sim', maxOrderUsd: maxUsd(), acctTail: decodeURIComponent(a).slice(-4),   // which account, on screen (3 Dec 2026)
    account: { equity, lastEquity: open ?? (equity != null && today != null ? equity - today : null), cash: num(b.CashBalance), buyingPower: num(b.BuyingPower), status: null, blocked: false },
    positions: [...held, ...pending.map(p => ({ symbol: p.symbol, qty: p.qty, side: 'long', avg: p.avg, last: p.avg, value: r2(p.qty * p.avg), pl: 0, plPct: 0, dayPl: null, pending: true }))],
    orders, fills, buysToday,
  };
}

/* TradeStation keeps no account-value history, so one point is recorded every 5 minutes while the panel is open. */
const histKey = (a: string) => `ts_equity_v1_${tsEnv()}_${a}`;
let lastRec = 0;
async function recordEquity(a: string, equity: number) {
  const now = Date.now();
  if (now - lastRec < 300_000) return;
  lastRec = now;
  const old = (await kv.get<[number, number][]>(histKey(a))) ?? [];
  if (old.length && now - old[old.length - 1][0] < 290_000) return;
  await kv.set(histKey(a), thinHistory([...old, [now, r2(equity)]], now));
}
const SPAN: Record<string, number> = { '1D': 1, '1W': 7, '1M': 31, '3M': 92, YTD: 366, '1Y': 366, ALL: 100_000 };
export async function tsHistory(range: string): Promise<{ points: [number, number][]; base: number | null }> {
  const a = await acct(), all = (await kv.get<[number, number][]>(histKey(a))) ?? [], now = Date.now();
  const etDay = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(t);
  const lastDay = all.length ? etDay(all[all.length - 1][0]) : '';
  const year = etDay(now).slice(0, 4);
  const points = all.filter(([t]) => (range === '1D' ? etDay(t) === lastDay : range === 'YTD' ? etDay(t).startsWith(year) : t >= now - (SPAN[range] ?? 1) * 86_400_000));
  return { points, base: points[0]?.[1] ?? null };
}

/* ---- sending -------------------------------------------------------------------------------------- */

type Sent = { Orders?: { OrderID?: string; Message?: string; Error?: string }[]; Errors?: { OrderID?: string; Message?: string; Error?: string }[] };
function checked(j: Sent): string[] {
  const bad = j.Errors?.[0] ?? j.Orders?.find(o => o.Error);
  if (bad) throw new Error(bad.Message || bad.Error || 'TradeStation refused it');
  return (j.Orders ?? []).flatMap(o => (o.OrderID ? [o.OrderID] : []));
}
async function post(body: Row): Promise<string[]> {
  const ids = checked(await api<Sent>('/orderexecution/orders', { method: 'POST', body: JSON.stringify(body) }));
  console.log('[ts/order]', tsEnv(), body.Symbol, body.TradeAction, body.Quantity, body.OrderType, body.LimitPrice ?? '', body.StopPrice ?? '', ids.join());
  return ids;
}
async function oco(orders: Row[]): Promise<string[]> {
  const ids = checked(await api<Sent>('/orderexecution/ordergroups', { method: 'POST', body: JSON.stringify({ Type: 'OCO', Orders: orders }) }));
  console.log('[ts/oco]', tsEnv(), orders.map(o => `${o.Symbol} ${o.TradeAction} ${o.Quantity} ${o.LimitPrice ?? o.StopPrice}`).join(' | '), ids.join());
  return ids;
}
export async function tsCancel(id: string): Promise<void> {
  await api(`/orderexecution/orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Cancels orders and waits (≤ 4 s) until they are really gone, looking every 0.1 s at first (3 Dec 2026: it was every 0.4 s, and a
 *  close is usually cancelled well before that). */
async function cancelAll(list: TsOrder[], sym: string): Promise<void> {
  if (!list.length) return;
  const ids = new Set(list.map(o => o.id));
  await Promise.all(list.map(o => tsCancel(o.id).catch(() => { /* already gone: the check below decides */ })));
  for (const t0 = Date.now(), tries = { n: 0 }; tries.n < 24 && Date.now() - t0 < 4000; tries.n++) {
    if (!(await openOrders(sym)).some(o => ids.has(o.id))) return;
    await wait(tries.n < 8 ? 100 : 250);
  }
}
export async function tsReplace(id: string, p: { limit?: number; stop?: number }): Promise<void> {
  const body: Row = {};
  if (p.limit) body.LimitPrice = px(p.limit);
  if (p.stop) {   // a moved stop never sits on a round price either (offRound); its side decides which way
    const o = (await openOrders().catch(() => [] as TsOrder[])).find(x => x.id === id);
    body.StopPrice = px(o ? offRound(r2(p.stop), o.side === 'buy' ? 'short' : 'long') : p.stop);
  }
  const j = await api<{ Error?: string; Message?: string }>(`/orderexecution/orders/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
  if (j?.Error) throw new Error(j.Message || j.Error);
}

const CLOSED = 'Market closed (8 pm – 4 am ET) — not sent; orders open again at 4:00 am ET';

/** The ticket. */
export async function tsPlace(input: Partial<OrderInput>): Promise<string> {
  const shaped = toAlpacaOrder(input);   // the same checks as the Alpaca ticket
  if ('error' in shaped) throw new Error(shaped.error);
  const sym = String(shaped.body.symbol), side = input.side as OrderSide, qty = Number(shaped.body.qty), type = input.type ?? 'market';
  const session = getMarketSession();
  if (input.ext && session === 'Closed') throw new Error(CLOSED);
  const [pos, q] = await Promise.all([position(sym), quote(sym)]);
  const act = actionFor(side, pos.qty, qty);
  if ('error' in act) throw new Error(act.error);
  const price = type === 'limit' || type === 'stop_limit' ? Number(input.limit) : type === 'stop' ? Number(input.stop) : q.last;
  const cap = capProblem(tsEnv(), maxUsd(), act.opening, qty, price);
  if (cap) throw new Error(cap);
  const duration = input.ext ? 'DYP' : input.tif === 'gtc' ? 'GTC' : 'DAY';
  await post(orderBody(await account(), sym, act.action, qty, { type, limit: input.limit, stop: input.stop, duration }));
  return `${tag()}${act.action} ${qty} ${sym} sent`;
}

/** A hotkey, a chart click or an SL / TP drag: { symbol, intent, qty, limit, price, stop, at }. */
export async function tsHotkey(b: Row): Promise<{ ok: boolean; message: string }> {
  const no = (message: string) => ({ ok: false, message });
  const sym = String(b.symbol ?? '').toUpperCase(), intent = String(b.intent);
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) return no('ticker looks wrong');
  if (!['buy', 'sell', 'flatten', 'stop', 'sl', 'tp', 'peel'].includes(intent)) return no('unknown hotkey');
  // A smart stop is only ever a stop on a position already held; it works like the other stops on either account
  // (owner, 2 Dec 2026: "we are just creating a stop").
  if (b.smart && intent !== 'sl') return no('a smart stop can only be a stop loss');
  const session = getMarketSession(), rth = session === 'Open';
  if (session === 'Closed' && ['buy', 'sell', 'flatten', 'peel'].includes(intent)) return no(CLOSED);
  try {
    const last = Number(b.price), acctId = await account();
    const marketClose = intent === 'flatten' && rth;   // a market close needs no price and is never blocked
    /* Reads that don't depend on each other go out together (owner, 3 Dec 2026: "closing orders is way delayed"). */
    const [q, pos, working] = await Promise.all([marketClose ? null : quote(sym), position(sym), intent === 'flatten' ? openOrders(sym) : null]);
    if (!marketClose) {
      const ref = q!.last;
      if (!(Number.isFinite(last) && last > 0)) return no(`No chart price for ${sym} — not sent`);
      if (!ref) return no(`Couldn't confirm ${sym}'s price with TradeStation — not sent`);
      if (Math.abs(last - ref) / ref > 0.01) return no(`${sym} chart price ${last.toFixed(2)} ≠ TradeStation last ${ref.toFixed(2)} — not sent (reload the chart)`);
    }
    const exitOnly = intent === 'sl' || intent === 'tp' || intent === 'peel';
    const { qty: held, fromFill } = exitOnly ? await heldOrFilled(sym, pos.qty) : { qty: pos.qty, fromFill: false };
    if (fromFill) console.log('[ts/lag] stop on a fill not yet in positions', sym, held);
    const long = held > 0;
    const posting = fromFill ? ' · TradeStation still posting the fill' : '';
    const exitSide: OrderSide = long ? 'sell' : 'buy', exitAction: Action = long ? 'SELL' : 'BUYTOCOVER';

    if (intent === 'flatten') {
      const open = working ?? [], began = Date.now();
      await cancelAll(open, sym);
      const cancelled = open.length ? ` · ${open.length} order${open.length === 1 ? '' : 's'} cancelled` : '';
      const now = await position(sym), left = Math.abs(now.qty);   // read last, always: a stop may have filled meanwhile, and must not be sold twice
      if (!left) return { ok: true, message: `No ${sym} position${cancelled}` };
      const side: OrderSide = now.qty > 0 ? 'sell' : 'buy', action: Action = now.qty > 0 ? 'SELL' : 'BUYTOCOVER';
      if (rth) await post(orderBody(acctId, sym, action, left, { type: 'market', duration: 'DAY' }));
      else await post(orderBody(acctId, sym, action, left, { type: 'limit', limit: limitFromLast(last, side), duration: 'DYP' }));
      console.log('[ts/time] flatten', sym, `${Date.now() - began} ms after the first reads`, `${open.length} cancelled`);
      return { ok: true, message: `${tag()}Flatten ${sym}: ${side} ${left} ${rth ? 'at market' : `@ ${px(limitFromLast(last, side))} ext`}${cancelled}` };
    }

    /* Peel (lib/broker/peel): sell 25 / 50 / 75 % of the position, rounded, then the stop (and take profit) again for the shares
       left at the same price; no stop before → the phone's Smart STP price (b.smartAt). The ticker's exits are cancelled first,
       as Flatten does, so the sell is never refused for shares a stop holds: the rest is unprotected for that second. */
    if (intent === 'peel') {
      const pct = Number(b.pct), q = Math.abs(held);
      if (!(PEEL_PCTS as readonly number[]).includes(pct)) return no('peel 25, 50 or 75 %');
      if (!q) return no(`No ${sym} position`);
      const n = peelQty(q, pct), left = q - n;
      const exits = (await openOrders(sym)).filter(o => o.side === exitSide);
      const sl = exits.find(o => o.type === 'stop' || o.type === 'stop_limit')?.stop ?? null, tp = exits.find(o => o.type === 'limit')?.limit ?? null;
      const smartAt = r2(Number(b.smartAt)), stopAt = sl ?? (smartAt > 0 && (long ? smartAt < last : smartAt > last) ? offRound(smartAt, long ? 'long' : 'short') : null);
      const protect = async (shares: number, at: number | null) => {
        const slBody = at != null ? orderBody(acctId, sym, exitAction, shares, { type: 'stop', stop: at, duration: 'GTC' }) : null;
        const tpBody = tp != null ? orderBody(acctId, sym, exitAction, shares, { type: 'limit', limit: tp, duration: 'GTC' }) : null;
        if (slBody && tpBody) await oco([tpBody, slBody]); else if (slBody || tpBody) await post((slBody ?? tpBody) as Row);
      };
      await cancelAll(exits, sym);
      const limit = rth ? null : limitFromLast(last, exitSide);
      try {
        await post(orderBody(acctId, sym, exitAction, n, limit != null ? { type: 'limit', limit, duration: 'DYP' } : { type: 'market', duration: 'DAY' }));
      } catch (e) {
        const back = exits.length ? await protect(q, sl).then(() => ' · your stop is back as it was', () => ` · your exit orders were cancelled, so ${sym} has NO stop now`) : '';
        return no(`Peel failed: ${(e as Error).message}${back}`);
      }
      const how = `${long ? 'sold' : 'covered'} ${n} ${sym} ${limit != null ? `@ ${px(limit)} ext` : 'at market'}`;
      if (!left) return { ok: true, message: `${tag()}Peel ${pct}%: ${how} (the whole position)` };
      try { await protect(left, stopAt); } catch (e) { return no(`Peeled: ${how}, but the new stop failed: ${(e as Error).message} · ${left} ${sym} have NO stop now`); }
      return { ok: true, message: `${tag()}Peel ${pct}%: ${how} · ${stopAt != null ? `stop ${left} @ ${px(stopAt)}` : `${left} left, no stop`}${rth ? '' : ' · stop works from the open'}${posting}` };
    }

    const exit = intent === 'sl' || intent === 'tp' ? intent : intent === 'stop' && held ? 'sl' : null;
    if (exit) {
      const asked = r2(Number(intent === 'stop' ? b.stop : b.at)), at = exit === 'sl' && asked > 0 && held ? offRound(asked, long ? 'long' : 'short') : asked, name = exit === 'sl' ? 'Stop loss' : 'Take profit';
      if (!(at > 0)) return no('no price');
      if (!held) return no(`No ${sym} position`);
      // A smart stop (the chart's ⇧P, lib/chart/smartStop): for the side still held.
      const smart = b.smart && typeof b.smart === 'object' ? (b.smart as Row) : null;
      if (smart && smart.side !== (long ? 'long' : 'short')) return no(`Your ${sym} position changed — press ⇧P again`);
      const wrong = exit === 'sl' ? (long ? at >= last : at <= last) : (long ? at <= last : at >= last);
      if (wrong) return no(`${name} has to be ${(exit === 'sl') === long ? 'below' : 'above'} the last price (${last.toFixed(2)})`);
      const exits = (await openOrders(sym)).filter(o => o.side === exitSide);
      // It never loosens a stop that is already there.
      const had = exits.find(o => o.type === 'stop' || o.type === 'stop_limit')?.stop ?? null;
      if (smart && had != null && (long ? had >= at : had <= at)) return no(`Your ${sym} stop at ${had.toFixed(2)} is already as tight or tighter — left alone`);
      /* A lone working stop for the whole position is changed in one call (owner, 3 Dec 2026: moving it "seems delayed"): quicker, and
         the position is never without a stop in between. Refused or unclear → read again and do it the old way, below. */
      const lone = exit === 'sl' && exits.length === 1 && exits[0].type === 'stop' && exits[0].qty === Math.abs(held) && !exits[0].filled ? exits[0] : null;
      let working2 = exits;
      if (lone) {
        try {
          const j = await api<{ Error?: string; Message?: string }>(`/orderexecution/orders/${encodeURIComponent(lone.id)}`, { method: 'PUT', body: JSON.stringify({ StopPrice: px(at) }) });
          if (j?.Error) throw new Error(j.Message || j.Error);
          console.log('[ts/move]', tsEnv(), sym, px(at), lone.id);
          return { ok: true, message: `${tag()}${name} ${Math.abs(held)} ${sym} @ ${at.toFixed(2)}${rth ? '' : ' · works from the open'}${posting}` };
        } catch (e) {
          console.error('[ts/move] refused', sym, (e as Error).message.slice(0, 200));
          working2 = (await openOrders(sym)).filter(o => o.side === exitSide);
        }
      }
      const sl = exit === 'sl' ? at : exits.find(o => o.type === 'stop' || o.type === 'stop_limit')?.stop ?? null;
      const tp = exit === 'tp' ? at : exits.find(o => o.type === 'limit')?.limit ?? null;
      await cancelAll(working2, sym);
      // Read again: a stop may have filled meanwhile. Still unposted → the fill's shares (fresh buys only, never after a sell).
      const left = Math.abs((await heldOrFilled(sym, (await position(sym)).qty)).qty);
      if (!left) return no(`The ${sym} position closed while its orders were being replaced`);
      const slBody = sl != null ? orderBody(acctId, sym, exitAction, left, { type: 'stop', stop: sl, duration: 'GTC' }) : null;
      const tpBody = tp != null ? orderBody(acctId, sym, exitAction, left, { type: 'limit', limit: tp, duration: 'GTC' }) : null;
      try {
        if (slBody && tpBody) await oco([tpBody, slBody]); else await post((slBody ?? tpBody) as Row);
      } catch (e) {
        // The old exits are already cancelled: say plainly that nothing protects the position now.
        return no(`${name} failed: ${(e as Error).message}${exits.length ? ` · your earlier exit order${exits.length > 1 ? 's were' : ' was'} cancelled, so ${sym} has NO exit order now` : ''}`);
      }
      return { ok: true, message: `${tag()}${name} ${left} ${sym} @ ${at.toFixed(2)}${slBody && tpBody ? ` · paired with ${exit === 'sl' ? `TP ${px(tp as number)}` : `SL ${px(sl as number)}`}` : ''}${rth ? '' : ' · works from the open'}${posting}` };
    }

    const qty = Number(b.qty);
    if (!Number.isInteger(qty) || qty <= 0) return no('set the hotkey shares first');
    if (intent === 'stop') {
      const raw = r2(Number(b.stop));
      if (!(raw > 0)) return no('no stop price');
      const side: OrderSide = raw > last ? 'buy' : 'sell', at = offRound(raw, side === 'sell' ? 'long' : 'short'), cap = capProblem(tsEnv(), maxUsd(), true, qty, at);
      if (cap) return no(cap);
      await post(orderBody(acctId, sym, side === 'buy' ? 'BUY' : 'SELLSHORT', qty, { type: 'stop', stop: at, duration: 'DAY' }));
      return { ok: true, message: `${tag()}${side === 'buy' ? 'Buy' : 'Sell short'} stop ${qty} ${sym} @ ${at.toFixed(2)}${rth ? '' : ' · works from the open'}` };
    }

    const side = intent as OrderSide, act = actionFor(side, held, qty);
    if ('error' in act) return no(act.error);
    const limit = !!b.limit || !rth ? limitFromLast(last, side) : null;
    const cap = capProblem(tsEnv(), maxUsd(), act.opening, qty, limit ?? last);
    if (cap) return no(cap);
    await post(orderBody(acctId, sym, act.action, qty, limit != null ? { type: 'limit', limit, duration: rth ? 'DAY' : 'DYP' } : { type: 'market', duration: 'DAY' }));
    return { ok: true, message: `${tag()}${{ BUY: 'Buy', SELL: 'Sell', SELLSHORT: 'Sell short', BUYTOCOVER: 'Cover' }[act.action]} ${qty} ${sym} ${limit != null ? `limit ${px(limit)}${rth ? '' : ' ext'}` : 'at market'}` };
  } catch (e) {
    return no(e instanceof NotConnected ? 'TradeStation is not connected' : (e as Error).message);
  }
}
