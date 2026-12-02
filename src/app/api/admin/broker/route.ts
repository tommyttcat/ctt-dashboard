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
import { alpaca, alpacaConfig, toAlpacaOrder } from '@/lib/alpaca';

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

/* eslint-disable @typescript-eslint/no-explicit-any -- Alpaca payloads */
export async function GET(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (!alpacaConfig()) return NextResponse.json({ configured: false }, { headers: NO_STORE });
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
      .filter((o: any) => !['pending_cancel', 'canceled', 'filled', 'expired', 'replaced'].includes(o.status)).map((o: any) => ({
      id: o.id, symbol: o.symbol, side: o.side, qty: num(o.qty), filled: num(o.filled_qty), type: o.type,
      limit: num(o.limit_price), stop: num(o.stop_price), tif: o.time_in_force, ext: !!o.extended_hours, status: o.status, at: o.submitted_at ?? o.created_at,
    })),
  }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (!sameOrigin(req)) return NextResponse.json({ error: 'wrong origin' }, { status: 403, headers: NO_STORE });
  const body = await req.json().catch(() => null);
  const shaped = toAlpacaOrder(body ?? {});
  if ('error' in shaped) return NextResponse.json({ error: shaped.error }, { status: 400, headers: NO_STORE });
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
  if (!id || !ID.test(id)) return NextResponse.json({ error: 'which order?' }, { status: 400, headers: NO_STORE });
  const b = await req.json().catch(() => ({}));
  const px = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? String(Math.round(v * 100) / 100) : undefined);
  const body: Record<string, string> = {};
  const lim = px(b?.limit), stp = px(b?.stop);
  if (lim) body.limit_price = lim;
  if (stp) body.stop_price = stp;
  if (!lim && !stp) return NextResponse.json({ error: 'no new price' }, { status: 400, headers: NO_STORE });
  const r = await alpaca<any>(`orders/${id}`, { method: 'PATCH', body });
  if (!r.ok) return NextResponse.json({ error: msg(r.data) }, { status: r.status >= 400 && r.status < 500 ? r.status : 502, headers: NO_STORE });
  return NextResponse.json({ ok: true, id: (r.data as any).id, status: (r.data as any).status }, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (!sameOrigin(req)) return NextResponse.json({ error: 'wrong origin' }, { status: 403, headers: NO_STORE });
  const id = req.nextUrl.searchParams.get('id');
  const close = (req.nextUrl.searchParams.get('close') || '').toUpperCase();
  const path = id && ID.test(id) ? `orders/${id}` : close && SYM.test(close) ? `positions/${encodeURIComponent(close)}` : null;
  if (!path) return NextResponse.json({ error: 'nothing to cancel' }, { status: 400, headers: NO_STORE });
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
