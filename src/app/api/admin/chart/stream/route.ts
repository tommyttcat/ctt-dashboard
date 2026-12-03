// app/api/admin/chart/stream/route.ts — live last prices for the charts, pushed from TradeStation's quote stream as trades happen
// (owner, 3 Dec 2026: "data feed seems slower than tradingview"). Admin only. Listens only: one GET to TradeStation, passed on as
// server-sent events. It can't place, move or cancel anything. The charts fall back to api/admin/chart/ticks (FMP, once a second)
// whenever this is not delivering (lib/chart/liveTicks).
//
// Cost: one open function while TapeDeck is in sight, ended and reopened every ~4.5 minutes; it replaces the once-a-second calls.
// No KV beyond the sign-in token, no FMP, no Webull. Owner only, flat in subscribers.

import { type NextRequest } from 'next/server';
import { brokerGuard } from '@/lib/broker/guard';
import { openStream, tsConfigured } from '@/lib/broker/tradestation';
import { JsonObjects, slimQuote } from '@/lib/broker/streamParse';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const LIFE_MS = 270_000, FLUSH_MS = 100;
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  if (!tsConfigured()) return new Response('not TradeStation', { status: 404 });
  const syms = Array.from(new Set((req.nextUrl.searchParams.get('s') || '').toUpperCase().split(',').map(x => x.trim()).filter(x => TICKER.test(x)))).slice(0, 30);
  if (!syms.length) return new Response('no tickers', { status: 400 });
  const ctl = new AbortController();
  req.signal.addEventListener('abort', () => ctl.abort());
  const life = setTimeout(() => ctl.abort(), LIFE_MS);
  let up: Response;
  try { up = await openStream(`/marketdata/stream/quotes/${syms.map(encodeURIComponent).join(',')}`, ctl.signal); }
  catch (e) { clearTimeout(life); return new Response((e as Error).message.slice(0, 200), { status: 502, headers: { 'Cache-Control': 'no-store' } }); }
  const enc = new TextEncoder(), dec = new TextDecoder(), objs = new JsonObjects();
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { ctl.abort(); } };
      const pend = new Map<string, { p: number; t: number; d?: 1 }>();
      let timer: ReturnType<typeof setTimeout> | null = null;
      const flush = () => { timer = null; if (pend.size) { send(`data: ${JSON.stringify(Object.fromEntries(pend))}\n\n`); pend.clear(); } };
      const delayed = new Set<string>();
      send('retry: 800\n\n');
      try {
        const rd = up.body!.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          for (const o of objs.push(dec.decode(value, { stream: true }))) {
            const q = slimQuote(o);
            if (!q) { if ('Heartbeat' in o) send('event: beat\ndata: 1\n\n'); continue; }
            if (q.delayed != null) { if (q.delayed) delayed.add(q.symbol); else delayed.delete(q.symbol); }
            if (q.last == null) continue;
            pend.set(q.symbol, { p: q.last, t: q.t ?? Date.now(), ...(delayed.has(q.symbol) ? { d: 1 as const } : {}) });
            if (!timer) timer = setTimeout(flush, FLUSH_MS);   // at most ten messages a second
          }
        }
      } catch { /* aborted, or TradeStation hung up: the browser reopens it */ }
      if (timer) clearTimeout(timer);
      clearTimeout(life);
      try { c.close(); } catch { /* already closed */ }
    },
    cancel() { clearTimeout(life); ctl.abort(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
