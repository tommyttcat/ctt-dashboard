// app/api/admin/broker/route.ts — the CTT chart's paper account (owner, 1 Dec 2026): Alpaca PAPER only (lib/alpaca).
// GET: account, positions and open orders in one answer for the side panel (3 Alpaca calls, no KV, admin only;
//      the panel polls it every 15 s while the tab is visible).
// POST: place an order (body: symbol, side, qty, type, limit?, stop?, tif?, ext?).
// PATCH ?id=<order id> { limit?, stop? }: move a working order (a dragged line on the chart).
// DELETE ?id=<order id>: cancel an order · ?close=<SYMBOL>: close that position at market.
// Writes check the Origin header too, so another site can't post an order through the admin cookie.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { alpaca, alpacaConfig, toAlpacaOrder, alpacaSettled } from '@/lib/alpaca';
import { getMarketSession } from '@/lib/indicators/marketScorecard';
import { NotConnected, tsConfigured, tsEnv } from '@/lib/broker/tradestation';
import { buildId } from '@/lib/chart/build';
import { tsCancel, tsHotkey, tsPlace, tsReplace, tsSnapshot } from '@/lib/broker/tsBroker';
import { wbCancel, wbConfigured, wbHotkey, wbPlace, wbReplace, wbSnapshot } from '@/lib/broker/wbBroker';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const ID = /^[0-9a-f-]{36}$/i;

async function admin() {
  const s = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return !!s?.isAdmin;
}
function sameOrigin(req: NextRequest) {
  const o = req.headers.get('origin');
  return !o || o === req.nextUrl.origin;
}
const msg = (d: unknown) => (d && typeof d === 'object' && 'message' in d ? String((d as { message?: unknown }).message ?? '') : '') || 'Alpaca refused it';

/* TradeStation takes over from Alpaca once its keys are set (owner, 2 Dec 2026). */
const tsError = (e: unknown) => (e instanceof NotConnected
  ? NextResponse.json({ configured: true, broker: 'tradestation', env: tsEnv(), connected: false, error: 'TradeStation is not connected' }, { status: 409, headers: NO_STORE })
  : NextResponse.json({ configured: true, broker: 'tradestation', env: tsEnv(), error: (e as Error).message }, { status: 502, headers: NO_STORE }));

/* ?b=wb — the tab is on Webull (owner, 10 Dec 2026: "one tab will be TradeStation and the other Webull"). Real money; lib/broker/wbBroker. */
const onWebull = (req: NextRequest) => req.nextUrl.searchParams.get('b') === 'wb';
const wbErr = (e: unknown) => NextResponse.json({ configured: true, broker: 'webull', env: 'live', error: (e as Error).message }, { status: 502, headers: NO_STORE });
const WB_ID = /^[0-9a-zA-Z]{8,40}$/;

/* eslint-disable @typescript-eslint/no-explicit-any -- Alpaca payloads */
export async function GET(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (onWebull(req)) {
    if (!wbConfigured()) return NextResponse.json({ configured: false, broker: 'webull' }, { headers: NO_STORE });
    try { return NextResponse.json({ ...(await wbSnapshot({ orders: req.nextUrl.searchParams.get('lite') !== '1', fast: req.nextUrl.searchParams.get('fast') === '1', live: req.nextUrl.searchParams.get('live') === '1' })), build: buildId() }, { headers: NO_STORE }); } catch (e) { return wbErr(e); }
  }
  if (tsConfigured()) {
    try { return NextResponse.json({ ...(await tsSnapshot()), build: buildId() }, { headers: NO_STORE }); } catch (e) { return tsError(e); }
  }
  if (!alpacaConfig()) return NextResponse.json({ configured: false }, { headers: NO_STORE });
  // ?debug=SYM — read-only: Alpaca's raw position + every order on the ticker (any status, legs nested), to see what
  // holds the shares when a close is refused (2 Dec 2026).
  const dbg = (req.nextUrl.searchParams.get('debug') || '').toUpperCase();
  if (dbg && SYM.test(dbg)) {
    const [pos, open, all] = await Promise.all([
      alpaca<any>(`positions/${encodeURIComponent(dbg)}`),
      alpaca<any[]>(`orders?status=open&symbols=${encodeURIComponent(dbg)}&limit=100&nested=true`),
      alpaca<any[]>(`orders?status=all&symbols=${encodeURIComponent(dbg)}&limit=30&nested=true&direction=desc`),
    ]);
    const slim = (o: any): any => ({ id: o.id, created: o.created_at, side: o.side, qty: o.qty, type: o.type, class: o.order_class, limit: o.limit_price, stop: o.stop_price, status: o.status, filled: o.filled_qty, fillPx: o.filled_avg_price, ext: o.extended_hours, tif: o.time_in_force, legs: Array.isArray(o.legs) ? o.legs.map(slim) : undefined });
    return NextResponse.json({ position: pos.data, open: Array.isArray(open.data) ? open.data.map(slim) : open.data, recent: Array.isArray(all.data) ? all.data.map(slim) : all.data }, { headers: NO_STORE });
  }
  // ?history=1 — the last 40 orders of any status, for checking what a hotkey actually sent (2 Dec 2026).
  if (req.nextUrl.searchParams.get('history')) {
    const h = await alpaca<any[]>('orders?status=all&limit=40&direction=desc');
    const rows = (Array.isArray(h.data) ? h.data : []).map((o: any) => ({
      created: o.created_at, symbol: o.symbol, side: o.side, type: o.type, qty: o.qty, limit: o.limit_price, stop: o.stop_price,
      status: o.status, filled: o.filled_qty, fillPx: o.filled_avg_price, filledAt: o.filled_at, ext: o.extended_hours, tif: o.time_in_force,
    }));
    return NextResponse.json({ orders: rows }, { headers: NO_STORE });
  }
  const [acct, pos, ord] = await Promise.all([alpaca<any>('account'), alpaca<any[]>('positions'), alpaca<any[]>('orders?status=open&limit=50&direction=desc&nested=true')]);
  if (!acct.ok) return NextResponse.json({ configured: true, error: msg(acct.data) }, { status: 502, headers: NO_STORE });
  const a = acct.data as any;
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  return NextResponse.json({
    configured: true,
    paper: true,
    account: {
      equity: num(a.equity), lastEquity: num(a.last_equity), cash: num(a.cash), buyingPower: num(a.buying_power),
      dayTradeCount: num(a.daytrade_count), status: a.status ?? null, blocked: !!(a.trading_blocked || a.account_blocked),
    },
    positions: (Array.isArray(pos.data) ? pos.data : []).map((p: any) => ({
      symbol: p.symbol, qty: num(p.qty), side: p.side, avg: num(p.avg_entry_price), last: num(p.current_price),
      value: num(p.market_value), pl: num(p.unrealized_pl), plPct: p.unrealized_plpc != null ? Number(p.unrealized_plpc) * 100 : null,
      dayPl: num(p.unrealized_intraday_pl),
    })),
    // OCO / bracket legs come nested under their parent; list them all. An order Alpaca is still cancelling is gone
    // as far as the owner is concerned (it lingered as "pending_cancel" and read as "can't cancel", 2 Dec 2026).
    orders: (Array.isArray(ord.data) ? ord.data : []).flatMap((o: any) => [o, ...(Array.isArray(o.legs) ? o.legs : [])])
      .filter((o: any) => !['canceled', 'filled', 'expired', 'replaced'].includes(o.status)).map((o: any) => ({
      id: o.id, symbol: o.symbol, side: o.side, qty: num(o.qty), filled: num(o.filled_qty), type: o.type,
      limit: num(o.limit_price), stop: num(o.stop_price), tif: o.time_in_force, ext: !!o.extended_hours, status: o.status, at: o.submitted_at ?? o.created_at,
    })),
  }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (!sameOrigin(req)) return NextResponse.json({ error: 'wrong origin' }, { status: 403, headers: NO_STORE });
  const body = await req.json().catch(() => null);
  if (onWebull(req)) {
    try { return NextResponse.json({ ok: true, message: await wbPlace(body ?? {}) }, { headers: NO_STORE }); } catch (e) { return wbErr(e); }
  }
  if (tsConfigured()) {
    try { return NextResponse.json({ ok: true, message: await tsPlace(body ?? {}) }, { headers: NO_STORE }); } catch (e) { return tsError(e); }
  }
  const shaped = toAlpacaOrder(body ?? {});
  if ('error' in shaped) return NextResponse.json({ error: shaped.error }, { status: 400, headers: NO_STORE });
  // 8 pm – 4 am ET Alpaca only queues extended-hours orders; on 1-2 Dec two such sells stuck in "pending cancel".
  if (shaped.body.extended_hours && getMarketSession() === 'Closed') return NextResponse.json({ error: 'Market closed (8 pm – 4 am ET) — extended-hours orders open again at 4:00 am ET' }, { status: 409, headers: NO_STORE });
  const r = await alpaca<any>('orders', { method: 'POST', body: shaped.body });
  if (!r.ok) return NextResponse.json({ error: msg(r.data) }, { status: r.status >= 400 && r.status < 500 ? r.status : 502, headers: NO_STORE });
  const o = r.data as any;
  return NextResponse.json({ ok: true, id: o.id, status: o.status }, { headers: NO_STORE });
}

/* PATCH ?id=<order id> { limit?, stop? }: move a working order — a dragged line on the chart (owner, 1 Dec 2026).
   Alpaca replaces the order (it gets a new id); the panel's next read draws it there. */
export async function PATCH(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (!sameOrigin(req)) return NextResponse.json({ error: 'wrong origin' }, { status: 403, headers: NO_STORE });
  const id = req.nextUrl.searchParams.get('id');
  if (!id || !(onWebull(req) ? WB_ID : tsConfigured() ? /^\d{3,20}$/ : ID).test(id)) return NextResponse.json({ error: 'which order?' }, { status: 400, headers: NO_STORE });
  const b = await req.json().catch(() => ({}));
  const px = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? String(Math.round(v * 100) / 100) : undefined);
  const body: Record<string, string> = {};
  const lim = px(b?.limit), stp = px(b?.stop);
  if (lim) body.limit_price = lim;
  if (stp) body.stop_price = stp;
  if (!lim && !stp) return NextResponse.json({ error: 'no new price' }, { status: 400, headers: NO_STORE });
  if (onWebull(req)) {
    try { await wbReplace(id, { limit: lim ? Number(lim) : undefined, stop: stp ? Number(stp) : undefined }); return NextResponse.json({ ok: true, id }, { headers: NO_STORE }); } catch (e) { console.error('[wb/move] refused', (e as Error).message?.slice(0, 200)); return wbErr(e); }
  }
  if (tsConfigured()) {
    try { await tsReplace(id, { limit: lim ? Number(lim) : undefined, stop: stp ? Number(stp) : undefined }); return NextResponse.json({ ok: true, id }, { headers: NO_STORE }); } catch (e) { console.error('[ts/move] refused', id, (e as Error).message?.slice(0, 200)); return tsError(e); }
  }
  /* A dragged SL / TP that is half of a pair (OCO): re-send the pair with the new price (review, 2 Dec 2026). */
  const all = await alpaca<any[]>('orders?status=open&limit=200&nested=true');
  const top = (Array.isArray(all.data) ? all.data : []).find((o: any) => o.id === id || (Array.isArray(o.legs) && o.legs.some((l: any) => l.id === id)));
  if (top && top.order_class === 'oco') {
    const legs: any[] = Array.isArray(top.legs) ? top.legs : [];
    const members = [top, ...legs];
    const tpO = members.find(o => o.type === 'limit'), slO = members.find(o => o.type === 'stop' || o.type === 'stop_limit');
    const tp = tpO?.id === id && lim ? lim : tpO?.limit_price, sl = slO?.id === id && stp ? stp : slO?.stop_price;
    if (!tp || !sl) return NextResponse.json({ error: 'could not read the SL / TP pair' }, { status: 502, headers: NO_STORE });
    const c = await alpaca<any>(`orders/${top.id}`, { method: 'DELETE' });
    if (!c.ok) return NextResponse.json({ error: msg(c.data) }, { status: c.status >= 400 && c.status < 500 ? c.status : 502, headers: NO_STORE });
    await alpacaSettled(members.map(o => o.id as string));
    const re = await alpaca<any>('orders', { method: 'POST', body: { symbol: top.symbol, side: top.side, qty: String(top.qty), time_in_force: 'gtc', type: 'limit', order_class: 'oco', take_profit: { limit_price: String(tp) }, stop_loss: { stop_price: String(sl) } } });
    if (!re.ok) return NextResponse.json({ error: `SL / TP cancelled but not re-sent: ${msg(re.data)} — set them again` }, { status: 502, headers: NO_STORE });
    return NextResponse.json({ ok: true, id: (re.data as any).id, status: (re.data as any).status }, { headers: NO_STORE });
  }
  const r = await alpaca<any>(`orders/${id}`, { method: 'PATCH', body });
  if (!r.ok) return NextResponse.json({ error: msg(r.data) }, { status: r.status >= 400 && r.status < 500 ? r.status : 502, headers: NO_STORE });
  return NextResponse.json({ ok: true, id: (r.data as any).id, status: (r.data as any).status }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (!sameOrigin(req)) return NextResponse.json({ error: 'wrong origin' }, { status: 403, headers: NO_STORE });
  const id = req.nextUrl.searchParams.get('id');
  const close = (req.nextUrl.searchParams.get('close') || '').toUpperCase();
  if (onWebull(req)) {
    try {
      if (id && WB_ID.test(id)) { await wbCancel(id); return NextResponse.json({ ok: true }, { headers: NO_STORE }); }
      if (close && SYM.test(close)) { const r = await wbHotkey({ symbol: close, intent: 'flatten' }); return NextResponse.json(r.ok ? { ok: true, message: r.message } : { error: r.message }, { status: r.ok ? 200 : 409, headers: NO_STORE }); }
      return NextResponse.json({ error: 'nothing to cancel' }, { status: 400, headers: NO_STORE });
    } catch (e) { return wbErr(e); }
  }
  if (tsConfigured()) {
    try {
      if (id && /^\d{3,20}$/.test(id)) { await tsCancel(id); return NextResponse.json({ ok: true }, { headers: NO_STORE }); }
      if (close && SYM.test(close)) { const r = await tsHotkey({ symbol: close, intent: 'flatten' }); return NextResponse.json(r.ok ? { ok: true, message: r.message } : { error: r.message }, { status: r.ok ? 200 : 409, headers: NO_STORE }); }
      return NextResponse.json({ error: 'nothing to cancel' }, { status: 400, headers: NO_STORE });
    } catch (e) { return tsError(e); }
  }
  const path = id && ID.test(id) ? `orders/${id}` : close && SYM.test(close) ? `positions/${encodeURIComponent(close)}` : null;
  if (!path) return NextResponse.json({ error: 'nothing to cancel' }, { status: 400, headers: NO_STORE });
  /* Half of an SL / TP pair (OCO): Alpaca cancels the pair together, so cancel it and re-send the half that should
     stay as a plain GTC order (review, 2 Dec 2026). */
  if (id && ID.test(id)) {
    const all = await alpaca<any[]>('orders?status=open&limit=200&nested=true');
    const top = (Array.isArray(all.data) ? all.data : []).find((o: any) => o.id === id || (Array.isArray(o.legs) && o.legs.some((l: any) => l.id === id)));
    if (top && top.order_class === 'oco') {
      const legs: any[] = Array.isArray(top.legs) ? top.legs : [];
      const keep = top.id === id ? legs[0] : top;
      const c = await alpaca<any>(`orders/${top.id}`, { method: 'DELETE' });
      if (!c.ok) return NextResponse.json({ error: msg(c.data) }, { status: c.status >= 400 && c.status < 500 ? c.status : 502, headers: NO_STORE });
      await alpacaSettled([top.id, ...legs.map(l => l.id as string)]);
      if (keep) {
        const body: Record<string, string> = { symbol: keep.symbol, side: keep.side, qty: String(keep.qty), time_in_force: 'gtc', type: keep.type };
        if (keep.limit_price) body.limit_price = String(keep.limit_price);
        if (keep.stop_price) body.stop_price = String(keep.stop_price);
        const re = await alpaca<any>('orders', { method: 'POST', body });
        if (!re.ok) return NextResponse.json({ error: `Cancelled, but the other half (${keep.type} ${keep.limit_price ?? keep.stop_price}) could not be re-sent: ${msg(re.data)}` }, { status: 502, headers: NO_STORE });
      }
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }
  }
  const r = await alpaca<any>(path, { method: 'DELETE' });
  if (!r.ok) return NextResponse.json({ error: msg(r.data) }, { status: r.status >= 400 && r.status < 500 ? r.status : 502, headers: NO_STORE });
  // Alpaca cancels asynchronously: wait (≤ 2 s) until the order has really left, so the panel's refresh doesn't still show it.
  for (let i = 0; id && ID.test(id) && i < 8; i++) {
    const o = await alpaca<any>(`orders/${id}`);
    if (!o.ok || ['canceled', 'filled', 'expired', 'replaced', 'rejected'].includes((o.data as any)?.status)) break;
    await new Promise(res => setTimeout(res, 250));
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
