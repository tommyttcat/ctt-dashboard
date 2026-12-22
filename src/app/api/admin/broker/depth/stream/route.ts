// app/api/admin/broker/depth/stream/route.ts — the order book of one ticker, pushed from TradeStation (owner, 22 Dec 2026). Admin
// only, listens only: one GET to TradeStation's market-depth stream (Matrix permission). At most one message a second.
//
// Cost: one open function per TapeDeck window in sight, per ticker charted (at most 4, lib/chart/bookFeed), 4 am-8 pm ET; reopened every ~4.5 minutes.
// KV: the sign-in token when a new instance starts. No FMP, no Webull. Owner only, flat in subscribers.

import { type NextRequest } from 'next/server';
import { brokerGuard } from '@/lib/broker/guard';
import { openStream, tsConfigured } from '@/lib/broker/tradestation';
import { JsonObjects } from '@/lib/broker/streamParse';
import { slimBook, type Book } from '@/lib/chart/book';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const LIFE_MS = 270_000, FLUSH_MS = 1000;

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  if (!tsConfigured()) return new Response('not TradeStation', { status: 404 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return new Response('ticker looks wrong', { status: 400 });
  const ctl = new AbortController();   // needs supportsCancellation in vercel.json: without it a left chart's stream ran on to LIFE_MS and used up TradeStation's quota (22 Dec 2026)
  req.signal.addEventListener('abort', () => ctl.abort());
  const life = setTimeout(() => ctl.abort(), LIFE_MS);
  let up: Response;
  try { up = await openStream(`/marketdata/stream/marketdepth/aggregates/${encodeURIComponent(s.replace('-', '.'))}?maxlevels=100`, ctl.signal); }
  catch (e) { clearTimeout(life); const why = (e as Error).message.slice(0, 200); console.warn('[ts/book]', s, why);
    // Told to the browser as an event (it can't read a failed stream's status): `none` = this ticker isn't in the data plan, `busy` = too many streams.
    const kind = /not entitled/i.test(why) ? 'none' : / 429:/.test(why) ? 'busy' : null;
    if (kind) return new Response(`event: refused\ndata: ${kind}\n\n`, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform' } });
    return new Response(why, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  const enc = new TextEncoder(), dec = new TextDecoder(), objs = new JsonObjects();
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (x: string) => { try { c.enqueue(enc.encode(x)); } catch { ctl.abort(); } };
      const from = Date.now();
      let last: Book | null = null, timer: ReturnType<typeof setTimeout> | null = null, logged = false;
      const flush = () => { timer = null; if (last) { send(`data: ${JSON.stringify(last)}\n\n`); last = null; } };
      send('retry: 3000\n\n');
      try {
        const rd = up.body!.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          for (const o of objs.push(dec.decode(value, { stream: true }))) {
            const book = slimBook(o);
            if (book) {
              // 10 s in: the first message can be a part-filled book. Levels, how far they reach, the 3 biggest a side.
              if (!logged && Date.now() - from > 10_000) {
                logged = true;
                const say = (l: Book['b']) => `${l.length} (${l[0]?.[0]} to ${l[l.length - 1]?.[0]}; big ${[...l].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => `${x[1]}@${x[0]}`).join(' ')})`;
                console.log('[ts/book]', s, 'bids', say(book.b), 'asks', say(book.a));
              }
              last = book;
              timer ??= setTimeout(flush, FLUSH_MS);
            } else if (o.Error) { console.warn('[ts/book]', s, JSON.stringify(o).slice(0, 200)); ctl.abort(); } else send('event: beat\ndata: 1\n\n');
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
