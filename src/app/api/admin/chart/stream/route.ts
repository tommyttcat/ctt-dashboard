// app/api/admin/chart/stream/route.ts — live last prices for the charts, pushed from TradeStation as trades happen (owner, 3 Dec
// 2026: "data feed seems slower than tradingview … about 1 second behind"). Admin only. Listens only: one GET to TradeStation per
// ticker (the forming 1-minute bar), passed on as one line of server-sent events. It can't place, move or cancel anything.
// The charts use api/admin/chart/ticks (FMP, once a second) for any ticker this is not delivering (lib/chart/liveTicks).
//
// Why the bar stream: timed side by side on SOXL in regular hours, 3 Dec 2026 — bars 87 updates in 37 s, the quote stream 29 and about
// half a second later, FMP once a second and about 1.3 s later.
//
// Cost: one open function while TapeDeck is in sight, ended and reopened every ~4.5 minutes; it replaces the once-a-second calls.
// KV: the sign-in token when a new instance starts. No FMP, no Webull. Owner only, flat in subscribers.

import { type NextRequest } from 'next/server';
import { brokerGuard } from '@/lib/broker/guard';
import { openStream, tsConfigured } from '@/lib/broker/tradestation';
import { JsonObjects, slimBar } from '@/lib/broker/streamParse';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const LIFE_MS = 270_000, FLUSH_MS = 100, MAX = 8;
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  if (!tsConfigured()) return new Response('not TradeStation', { status: 404 });
  const syms = Array.from(new Set((req.nextUrl.searchParams.get('s') || '').toUpperCase().split(',').map(x => x.trim()).filter(x => TICKER.test(x)))).slice(0, MAX);
  if (!syms.length) return new Response('no tickers', { status: 400 });
  const ctl = new AbortController();
  req.signal.addEventListener('abort', () => ctl.abort());
  const life = setTimeout(() => ctl.abort(), LIFE_MS);
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { ctl.abort(); } };
      const pend = new Map<string, { p: number; t: number }>(), beats = new Set<string>();
      let timer: ReturnType<typeof setTimeout> | null = null;
      const flush = () => {
        timer = null;
        if (pend.size) { send(`data: ${JSON.stringify(Object.fromEntries(pend))}\n\n`); pend.clear(); }
        if (beats.size) { send(`event: beat\ndata: ${[...beats].join(',')}\n\n`); beats.clear(); }
      };
      const soon = () => { if (!timer) timer = setTimeout(flush, FLUSH_MS); };   // at most ten messages a second
      send('retry: 800\n\n');
      await Promise.all(syms.map(async sym => {
        try {
          const up = await openStream(`/marketdata/stream/barcharts/${encodeURIComponent(sym.replace('-', '.'))}?interval=1&unit=Minute&barsback=1&sessiontemplate=USEQPreAndPost`, ctl.signal);
          const rd = up.body!.getReader(), dec = new TextDecoder(), objs = new JsonObjects();
          for (;;) {
            const { done, value } = await rd.read();
            if (done) break;
            for (const o of objs.push(dec.decode(value, { stream: true }))) {
              const q = slimBar(o, Date.now());
              if (q) { pend.set(sym, q); soon(); } else if ('Heartbeat' in o) { beats.add(sym); soon(); }
            }
          }
        } catch { /* aborted, refused or dropped: this ticker goes back to the once-a-second prices */ }
      }));
      if (timer) clearTimeout(timer);
      clearTimeout(life);
      try { c.close(); } catch { /* already closed */ }
    },
    cancel() { clearTimeout(life); ctl.abort(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
}
