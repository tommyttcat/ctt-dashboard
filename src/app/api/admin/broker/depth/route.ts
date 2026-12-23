// app/api/admin/broker/depth/route.ts — does the owner's TradeStation plan send the order book, and how deep (owner, 22 Dec 2026:
// "I want this data levels in TD")? Admin only, read only: one market-depth stream, open 6 s at most, then a summary. No orders, no
// polling; KV only for the usual sign-in. A check for now; the chart's levels get built on it if the plan has depth.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { JsonObjects } from '@/lib/broker/streamParse';
import { NotConnected, forgetMemory, num, openStream, tsEnv } from '@/lib/broker/tradestation';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Side = Record<string, unknown>[];
type Book = { Bids?: Side; Asks?: Side; Error?: string; Message?: string };
const OPEN_MS = 6_000, ENOUGH = 5;

/** The last full book of up to ENOUGH messages, and whatever error the stream itself carried. */
async function read(path: string): Promise<{ book: Book | null; books: number; error: string | null }> {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), OPEN_MS);
  let book: Book | null = null, books = 0, error: string | null = null;
  try {
    const res = await openStream(path, ac.signal), reader = res.body!.getReader(), dec = new TextDecoder(), parse = new JsonObjects();
    while (books < ENOUGH && !error) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const x of parse.push(dec.decode(value, { stream: true }))) {
        const j = x as Book | null;
        if (j?.Error) error = `${j.Error}${j.Message ? `: ${j.Message}` : ''}`.slice(0, 200);
        else if (Array.isArray(j?.Bids) || Array.isArray(j?.Asks)) { book = j; books++; }
      }
    }
  } catch (e) {
    if (e instanceof NotConnected) throw e;
    if (!ac.signal.aborted) error = String((e as Error)?.message ?? e).slice(0, 200);
  } finally { clearTimeout(timer); ac.abort(); }
  return { book, books, error };
}

const side = (rows: Side | undefined) => {
  const l = (rows ?? []).map(r => ({ price: num(r.Price), size: num(r.TotalSize) ?? num(r.Size) })).filter((x): x is { price: number; size: number } => x.price != null && x.size != null);
  return { levels: new Set(l.map(x => x.price)).size, rows: l.length, nearest: l[0]?.price ?? null, furthest: l[l.length - 1]?.price ?? null, biggest: [...l].sort((a, b) => b.size - a.size).slice(0, 5) };
};

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || 'SOXL').trim().toUpperCase();
  if (!/^[A-Z][A-Z.]{0,7}$/.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const noStore = { headers: { 'Cache-Control': 'no-store' } };
  try {
    forgetMemory();   // use the newest sign-in
    const { book, books, error } = await read(`/marketdata/stream/marketdepth/aggregates/${encodeURIComponent(s)}?maxlevels=100`);
    // TradeStation's other depth feed, one row per exchange: does it reach further (23 Dec 2026)? After the first, so only one more stream is open.
    const q = await read(`/marketdata/stream/marketdepth/quotes/${encodeURIComponent(s)}?maxlevels=100`);
    const quotes = { depth: !!q.book, error: q.error, bids: side(q.book?.Bids), asks: side(q.book?.Asks), names: [...new Set([...(q.book?.Bids ?? []), ...(q.book?.Asks ?? [])].map(r => String(r.Name ?? '')))].slice(0, 20) };
    const out = { symbol: s, quotes, env: tsEnv(), depth: !!book, messages: books, error, bids: side(book?.Bids), asks: side(book?.Asks), sample: book?.Bids?.[0] ?? book?.Asks?.[0] ?? null };
    console.log('[ts/depth]', JSON.stringify(out));
    return NextResponse.json(out, noStore);
  } catch (e) {
    if (e instanceof NotConnected) return NextResponse.json({ symbol: s, depth: false, error: 'TradeStation is not connected' }, noStore);
    return NextResponse.json({ symbol: s, depth: false, error: 'check failed' }, { status: 502, ...noStore });
  }
}
