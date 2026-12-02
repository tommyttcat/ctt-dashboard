// app/api/admin/broker/hotkey/route.ts — the chart's ⇧B / ⇧S / ⇧F on the Alpaca PAPER account (owner, 1 Dec 2026).
// POST { symbol, intent: 'buy' | 'sell' | 'flatten', qty, limit?: boolean }:
//   buy / sell — qty shares (sell shorts when flat): at market, or with `limit` (⇧L mode) a marketable limit off
//                the LAST price — the chart's own last trade, sent by the page as `price` — buys at last + offset,
//                sells at last − offset, offset 0.05% of price, min 1¢ (lib/alpaca limitFromLast; owner, 1 Dec 2026).
//   flatten — cancels the symbol's open orders, then closes the position at market.
// Outside regular hours every order is a DAY extended-hours LIMIT priced the same way, the only kind Alpaca takes then.
// Admin cookie + same origin; fires at once (the owner's choice: no confirm). Alpaca calls only, no KV.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { alpaca, alpacaConfig, toAlpacaOrder, limitFromLast, alpacaLastTrade } from '@/lib/alpaca';
import { getMarketSession } from '@/lib/indicators/marketScorecard';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const out = (message: string, ok = true, status = 200) => NextResponse.json({ ok, message }, { status, headers: NO_STORE });
const why = (d: unknown) => (d && typeof d === 'object' && 'message' in d ? String((d as { message?: unknown }).message ?? '') : '') || 'Alpaca refused it';

/* eslint-disable @typescript-eslint/no-explicit-any -- Alpaca payloads */
const DONE = ['canceled', 'filled', 'expired', 'replaced', 'rejected', 'done_for_day'];
/** Waits (≤ ~5 s) until every order id has left Alpaca's working states. */
async function settled(ids: string[]) {
  let left = ids;
  for (let i = 0; left.length && i < 20; i++) {
    await new Promise(res => setTimeout(res, 250));
    const st = await Promise.all(left.map(id => alpaca<any>(`orders/${id}`)));
    left = left.filter((_, k) => st[k].ok && !DONE.includes((st[k].data as any)?.status));
  }
}
export async function POST(req: NextRequest) {
  const s = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s?.isAdmin) return out('unauthorized', false, 401);
  const origin = req.headers.get('origin');
  if (origin && origin !== req.nextUrl.origin) return out('wrong origin', false, 403);
  if (!alpacaConfig()) return out('Alpaca paper is not set up', false, 503);

  const b = await req.json().catch(() => ({}));
  const sym = String(b?.symbol ?? '').toUpperCase();
  const intent = b?.intent;
  if (!SYM.test(sym)) return out('ticker looks wrong', false, 400);
  if (intent !== 'buy' && intent !== 'sell' && intent !== 'flatten' && intent !== 'stop' && intent !== 'sl' && intent !== 'tp') return out('unknown hotkey', false, 400);
  const rth = getMarketSession() === 'Open';
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const last = Number(b?.price);
  /* The chart's last price is used only when the broker's own last trade agrees with it (within 1%): on 2 Dec 2026 a
     SOXL buy went in at ~44.77 while the chart showed 41.61 — the pane handed over a stale price. Disagree, or no
     broker price to check against → nothing is sent. */
  const ref = intent === 'flatten' && rth ? null : await alpacaLastTrade(sym);   // flatten in hours is a market close: never blocked
  const priceProblem = (): string | null => {
    if (!(Number.isFinite(last) && last > 0)) return `No chart price for ${sym} — not sent`;
    if (!ref) return `Couldn't confirm ${sym}'s price with Alpaca — not sent`;
    if (Math.abs(last - ref.p) / ref.p > 0.01) return `${sym} chart price ${last.toFixed(2)} ≠ Alpaca last ${ref.p.toFixed(2)} — not sent (reload the chart)`;
    return null;
  };
  const bad = intent === 'flatten' && rth ? null : priceProblem();
  if (bad) return out(bad, false, 409);
  const lastPrice = async () => last;

  if (intent === 'flatten') {
    // Every working order on the name, OCO / bracket legs included; cancel the parents and wait until each one is
    // really cancelled — Alpaca keeps the shares held until then and the close is refused "insufficient qty" (2 Dec 2026).
    const open = await alpaca<any[]>(`orders?status=open&symbols=${encodeURIComponent(sym)}&limit=100&nested=true`);
    const parents = (Array.isArray(open.data) ? open.data : []);
    const ids = parents.map((o: any) => o.id as string);
    await Promise.all(ids.map(id => alpaca(`orders/${id}`, { method: 'DELETE' })));
    await settled(parents.flatMap((o: any) => [o.id as string, ...(Array.isArray(o.legs) ? o.legs.map((l: any) => l.id as string) : [])]));
    const pos = await alpaca<any>(`positions/${encodeURIComponent(sym)}`);
    const cancelled = ids.length ? ` · ${ids.length} order${ids.length === 1 ? '' : 's'} cancelled` : '';
    if (!pos.ok) return out(`No ${sym} position${cancelled}`);
    const qty = Math.abs(Number((pos.data as any).qty) || 0);
    const long = Number((pos.data as any).qty) > 0;
    if (!qty) return out(`No ${sym} position${cancelled}`);
    if (rth) {
      let c = await alpaca<any>(`positions/${encodeURIComponent(sym)}`, { method: 'DELETE' });
      for (let i = 0; !c.ok && /insufficient/i.test(why(c.data)) && i < 4; i++) {   // shares still held a beat after the cancel
        await new Promise(res => setTimeout(res, 500));
        c = await alpaca<any>(`positions/${encodeURIComponent(sym)}`, { method: 'DELETE' });
      }
      if (c.ok) return out(`Flatten ${sym}: ${long ? 'sell' : 'buy'} ${qty} at market${cancelled}`);
      // Say what is still holding the shares, so the refusal can be acted on.
      const left = await alpaca<any[]>(`orders?status=open&symbols=${encodeURIComponent(sym)}&limit=100&nested=true`);
      const still = (Array.isArray(left.data) ? left.data : []).flatMap((o: any) => [o, ...(Array.isArray(o.legs) ? o.legs : [])])
        .map((o: any) => `${o.side} ${o.qty} ${o.type}${o.limit_price ? ` ${o.limit_price}` : ''}${o.stop_price ? ` ${o.stop_price}` : ''} (${o.status})`).join(', ');
      return out(`Flatten failed: ${why(c.data)}${still ? ` · still working: ${still}` : ''}`, false, 502);
    }
    const lp = await lastPrice();
    if (!lp) return out(`Flatten ${sym}: no last price for the after-hours limit`, false, 502);
    const px = limitFromLast(lp, long ? 'sell' : 'buy');
    const shaped = toAlpacaOrder({ symbol: sym, side: long ? 'sell' : 'buy', qty, type: 'limit', limit: r2(px), tif: 'day', ext: true });
    if ('error' in shaped) return out(shaped.error, false, 400);
    const o = await alpaca<any>('orders', { method: 'POST', body: shaped.body });
    return o.ok ? out(`Flatten ${sym}: ${long ? 'sell' : 'buy'} ${qty} @ ${r2(px).toFixed(2)} ext${cancelled}`) : out(`Flatten failed: ${why(o.data)}`, false, 502);
  }

  /* SL / TP dragged off a position's tag (owner, 2 Dec 2026, TradingView's hover options): an exit for the whole
     position at `at`. Alpaca holds the shares for one working exit, so when the other side is already working both
     are re-sent as one OCO (filling one cancels the other). GTC. */
  if (intent === 'sl' || intent === 'tp') {
    const at = r2(Number(b?.at));
    if (!(at > 0)) return out('no price', false, 400);
    const pos = await alpaca<any>(`positions/${encodeURIComponent(sym)}`);
    const held = pos.ok ? Number((pos.data as any).qty) || 0 : 0;
    if (!held) return out(`No ${sym} position`, false, 400);
    const long = held > 0, side: 'buy' | 'sell' = long ? 'sell' : 'buy', n = Math.abs(held);
    const wrong = intent === 'sl' ? (long ? at >= last : at <= last) : (long ? at <= last : at >= last);
    if (wrong) return out(`${intent === 'sl' ? 'Stop loss' : 'Take profit'} has to be ${(intent === 'sl') === long ? 'below' : 'above'} the last price (${last.toFixed(2)})`, false, 400);
    const open = await alpaca<any[]>(`orders?status=open&symbols=${encodeURIComponent(sym)}&limit=100&nested=true`);
    const exits = (Array.isArray(open.data) ? open.data : []).flatMap((o: any) => [o, ...(Array.isArray(o.legs) ? o.legs : [])]).filter((o: any) => o.status !== 'pending_cancel' && o.status !== 'canceled').filter((o: any) => o.side === side);
    const oldStop = exits.find((o: any) => o.type === 'stop' || o.type === 'stop_limit');
    const oldTp = exits.find((o: any) => o.type === 'limit');
    const slPx = intent === 'sl' ? at : oldStop ? Number(oldStop.stop_price) : null;
    const tpPx = intent === 'tp' ? at : oldTp ? Number(oldTp.limit_price) : null;
    // Cancel the top-level orders only: cancelling an OCO's parent takes its leg with it.
    const parents = (Array.isArray(open.data) ? open.data : []).filter((o: any) => o.side === side && o.status !== 'pending_cancel');
    await Promise.all(parents.map((o: any) => alpaca(`orders/${o.id}`, { method: 'DELETE' })));
    for (let i = 0; exits.length && i < 16; i++) {
      await new Promise(res => setTimeout(res, 250));
      const still = await alpaca<any[]>(`orders?status=open&symbols=${encodeURIComponent(sym)}&limit=100`);
      if (!(Array.isArray(still.data) && still.data.some((o: any) => o.side === side))) break;
    }
    const base = { symbol: sym, side, qty: String(n), time_in_force: 'gtc' };
    const body = slPx != null && tpPx != null
      ? { ...base, type: 'limit', limit_price: String(tpPx), order_class: 'oco', take_profit: { limit_price: String(tpPx) }, stop_loss: { stop_price: String(slPx) } }
      : slPx != null ? { ...base, type: 'stop', stop_price: String(slPx) } : { ...base, type: 'limit', limit_price: String(tpPx) };
    const o = await alpaca<any>('orders', { method: 'POST', body });
    if (!o.ok) return out(`${intent === 'sl' ? 'Stop loss' : 'Take profit'} failed: ${why(o.data)}`, false, 502);
    return out(`${intent === 'sl' ? 'Stop loss' : 'Take profit'} ${n} ${sym} @ ${at.toFixed(2)}${slPx != null && tpPx != null ? ` · OCO with ${intent === 'sl' ? `TP ${tpPx.toFixed(2)}` : `SL ${slPx.toFixed(2)}`}` : ''}${rth ? '' : ' · works from the open'}`);
  }

  /* ⇧X + click: a STOP order at `stop` (owner, 1 Dec 2026). Holding the name, it protects the whole position (sell
     stop under a long, buy stop over a short); flat, an entry stop for the hotkey shares — buy above the last
     price, sell below. Alpaca triggers stops in regular hours only, so one placed after hours waits for the open. */
  if (intent === 'stop') {
    const stopPx = r2(Number(b?.stop));
    if (!(stopPx > 0)) return out('no stop price', false, 400);
    const pos = await alpaca<any>(`positions/${encodeURIComponent(sym)}`);
    const held = pos.ok ? Number((pos.data as any).qty) || 0 : 0;
    const lp = await lastPrice();
    let side: 'buy' | 'sell', n: number;
    if (held) {
      side = held > 0 ? 'sell' : 'buy';
      n = Math.abs(held);
      if (lp != null && (side === 'sell' ? stopPx >= lp : stopPx <= lp)) return out(`A ${side} stop has to be ${side === 'sell' ? 'below' : 'above'} the last price (${lp.toFixed(2)})`, false, 400);
    } else {
      n = Number(b?.qty);
      if (!Number.isInteger(n) || n <= 0) return out('set the hotkey shares first', false, 400);
      if (lp == null) return out(`No last price for ${sym}`, false, 502);
      side = stopPx > lp ? 'buy' : 'sell';
    }
    const shaped = toAlpacaOrder({ symbol: sym, side, qty: n, type: 'stop', stop: stopPx, tif: 'day' });
    if ('error' in shaped) return out(shaped.error, false, 400);
    const o = await alpaca<any>('orders', { method: 'POST', body: shaped.body });
    if (!o.ok) return out(`Stop failed: ${why(o.data)}`, false, 502);
    return out(`${side === 'buy' ? 'Buy' : 'Sell'} stop ${n} ${sym} @ ${stopPx.toFixed(2)}${held ? ' (protects the position)' : ''}${rth ? '' : ' · triggers from the open'} · ${(o.data as any).status ?? 'sent'}`);
  }

  const qty = Number(b?.qty);
  if (!Number.isInteger(qty) || qty <= 0) return out('set the hotkey shares first', false, 400);
  const asLimit = !!b?.limit || !rth;
  const lp = asLimit ? await lastPrice() : null;
  if (asLimit && !lp) return out(`No last price for ${sym}`, false, 502);
  const px = lp != null ? limitFromLast(lp, intent) : null;
  const shaped = toAlpacaOrder(asLimit
    ? { symbol: sym, side: intent, qty, type: 'limit', limit: r2(px as number), tif: 'day', ext: !rth }
    : { symbol: sym, side: intent, qty, type: 'market', tif: 'day' });
  if ('error' in shaped) return out(shaped.error, false, 400);
  const o = await alpaca<any>('orders', { method: 'POST', body: shaped.body });
  const verb = intent === 'buy' ? 'Buy' : 'Sell';
  if (!o.ok) return out(`${verb} failed: ${why(o.data)}`, false, 502);
  return out(`${verb} ${qty} ${sym} ${asLimit ? `limit ${r2(px as number).toFixed(2)}${rth ? '' : ' ext'}` : 'at market'} · ${(o.data as any).status ?? 'sent'}`);
}
