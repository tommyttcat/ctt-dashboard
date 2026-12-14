// app/api/admin/broker/stream/route.ts — the held positions as TradeStation reports them, pushed to the Trade panel (owner,
// 3 Dec 2026: "this is still really slow"; TradeStation's last price measured 1-2 s ahead of FMP's). Admin only. Listens only:
// one GET to TradeStation's position stream, passed on as server-sent events. It can't place, move or cancel anything.
//
// Cost: one open function while the panel shows a position and the tab is visible (the browser closes it otherwise), ended and
// reopened every ~4.5 minutes. No KV beyond the sign-in token, no FMP, no Webull. Owner only, flat in subscribers.

import { type NextRequest } from 'next/server';
import { brokerGuard } from '@/lib/broker/guard';
import { account, openStream, tsConfigured } from '@/lib/broker/tradestation';
import { JsonObjects, PositionNames, slimPosition } from '@/lib/broker/streamParse';
import { wbAccount, wbConfigured, wbHeld } from '@/lib/broker/wbBroker';
import { WbBook, orderEvent } from '@/lib/broker/wbEvents';
import { webullEventsSubscribe } from '@/lib/webull';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const LIFE_MS = 270_000;

const SSE_HEADERS = { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' };

/* ?b=wb — Webull's trade-events stream (owner, 10 Dec 2026: "add the Webull live order stream so stops update faster"). One POST to
   events-api.webull.com/subscribe/sse (subscribeType 1: order events), turned into the same position messages as TradeStation's
   (lib/broker/wbEvents) so the panel needs no second path. Listens only. Webull allows ONE subscription per app key: while another
   is open (this function's last life, still closing; another device) it answers 429 or a numOfConnExceed frame, so this tries a few
   times and otherwise ends, and the panel keeps its 15-second reads. Cost: one open function while a Webull tab holds a position
   or waits on an order, reopened every ~4.5 minutes, plus one positions read per opening. No KV. Owner only. */
async function webull(req: NextRequest): Promise<Response> {
  if (!wbConfigured()) return new Response('not Webull', { status: 404 });
  const ctl = new AbortController();
  req.signal.addEventListener('abort', () => ctl.abort());
  const life = setTimeout(() => ctl.abort(), LIFE_MS);
  let up: { body: ReadableStream<Uint8Array> } | null = null, why = '';
  try {
    const accounts = [await wbAccount()];
    for (let i = 0; i < 4 && !ctl.signal.aborted; i++) {
      const body = JSON.stringify({ subscribeType: 1, timestamp: Date.now(), accounts });
      // HTTP/2 only (lib/webull webullEventsSubscribe): a plain fetch got 464 on every try 10-14 Dec 2026.
      const r = await webullEventsSubscribe(body, ctl.signal);
      if (r.status === 200 && r.body) { up = { body: r.body }; console.log('[wb/stream] subscribed'); break; }
      why = `${r.status} ${r.text.slice(0, 160)}`;
      console.warn('[wb/stream] subscribe', why);
      if (r.status !== 429) break;
      await new Promise(res => setTimeout(res, 1500 * (i + 1)));   // the last subscription is still closing
    }
  } catch (e) { why = (e as Error).message.slice(0, 160); }
  if (!up) { clearTimeout(life); return new Response(why || 'no stream', { status: 502, headers: { 'Cache-Control': 'no-store' } }); }
  // The panel sends the positions it shows (?held=SYM:qty:avg,...; empty = flat), so opening costs no Webull positions read
  // (owner, 14 Dec 2026: that read on every flip crowded out the next order's). Without it, one read as before.
  const heldQ = req.nextUrl.searchParams.get('held');
  const start = heldQ != null
    ? heldQ.split(',').filter(Boolean).map(t => { const [symbol, q, a] = t.split(':'); return { symbol: (symbol ?? '').toUpperCase(), qty: Number(q) || 0, avg: a ? Number(a) || null : null }; }).filter(p => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(p.symbol) && p.qty)
    : await wbHeld().catch(() => []);
  const book = new WbBook(start);
  const enc = new TextEncoder(), dec = new TextDecoder();
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { ctl.abort(); } };
      send('retry: 2000\n\n');
      let buf = '', ev = 'message', data: string[] = [];
      try {
        const rd = up!.body!.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).replace(/\r$/, '');
            buf = buf.slice(nl + 1);
            if (line === '') {
              const d = data.join('\n'), name = ev;
              ev = 'message'; data = [];
              if (name === 'event') {
                const o = orderEvent(d), m = o ? book.apply(o) : null;
                if (o) console.log('[wb/stream]', String(o.symbol ?? '?'), String(o.side ?? ''), String(o.scene_type ?? ''), String(o.filled_qty ?? ''), m ? (m.refresh ? 'read' : `→ ${m.qty}`) : '-', new Date().toISOString());
                send(m ? `data: ${JSON.stringify(m)}\n\n` : ': \n\n');
              } else if (name === 'authError' || name === 'subscribeExpired' || name === 'numOfConnExceed') {
                console.warn('[wb/stream]', name, d.slice(0, 160));
                ctl.abort();
              } else send(': \n\n');   // subscribeSuccess, ping: keeps the browser's connection warm
              continue;
            }
            if (line.startsWith(':')) continue;
            const k = line.indexOf(':'), field = k < 0 ? line : line.slice(0, k), val = k < 0 ? '' : line.slice(k + 1).replace(/^ /, '');
            if (field === 'event') ev = val; else if (field === 'data') data.push(val);
          }
        }
      } catch { /* aborted, or Webull hung up: the browser reopens it */ }
      clearTimeout(life);
      try { c.close(); } catch { /* already closed */ }
    },
    cancel() { clearTimeout(life); ctl.abort(); },
  });
  return new Response(body, { headers: SSE_HEADERS });
}

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  if (req.nextUrl.searchParams.get('b') === 'wb') return webull(req);
  if (!tsConfigured()) return new Response('not TradeStation', { status: 404 });
  const ctl = new AbortController();
  req.signal.addEventListener('abort', () => ctl.abort());
  const life = setTimeout(() => ctl.abort(), LIFE_MS);
  let up: Response;
  try { up = await openStream(`/brokerage/stream/accounts/${encodeURIComponent(await account())}/positions`, ctl.signal); }
  catch (e) { clearTimeout(life); return new Response((e as Error).message.slice(0, 200), { status: 502, headers: { 'Cache-Control': 'no-store' } }); }
  const enc = new TextEncoder(), dec = new TextDecoder(), objs = new JsonObjects(), seen = new Map<string, number>(), names = new PositionNames();
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { ctl.abort(); } };
      send('retry: 800\n\n');
      try {
        const rd = up.body!.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          for (const raw of objs.push(dec.decode(value, { stream: true }))) {
            const o = names.fill(raw);
            if (raw.Deleted === true || raw.Deleted === 'true') console.log('[ts/stream] deleted', JSON.stringify(raw).slice(0, 160), '→', String(o.Symbol ?? '?'), new Date().toISOString());
            const p = slimPosition(o);
            // A closing we can't name still tells the panel to read now ("?" = some position closed).
            if (!p && (raw.Deleted === true || raw.Deleted === 'true')) { send(`data: ${JSON.stringify({ symbol: '?', qty: 0, last: null, pl: null, gone: true })}\n\n`); continue; }
            // When the stream sees a position change, for timing it against the order (owner, 10 Dec 2026: exits "10 seconds or more").
            if (p && p.qty != null && seen.get(p.symbol) !== p.qty) { if (seen.has(p.symbol) || p.gone) console.log('[ts/stream]', p.symbol, `${seen.get(p.symbol) ?? 0} → ${p.qty}`, new Date().toISOString()); seen.set(p.symbol, p.qty); }
            send(p ? `data: ${JSON.stringify(p)}\n\n` : ': \n\n');
          }
        }
      } catch { /* aborted, or TradeStation hung up: the browser reopens it */ }
      clearTimeout(life);
      try { c.close(); } catch { /* already closed */ }
    },
    cancel() { clearTimeout(life); ctl.abort(); },
  });
  return new Response(body, { headers: SSE_HEADERS });
}
