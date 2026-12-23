// app/api/admin/broker/gex/route.ts — call wall, put wall, gamma flip and the busiest contracts (lib/chart/optFlow) for one ticker, from TradeStation's live option chain (owner,
// 23 Dec 2026: "build it"). Admin only, read only. GET ?s=QQQ → GexResult + { s, at }, or { s, none } when the ticker has no options.
//
// Cost: one build = a quote, the expiration list and up to 6 chain streams, 5 at once and each closed as soon as it is read. TradeStation allows
// 10 option chain streams at a time, counted apart from the order book's, so two devices fit. Kept 4 minutes per instance and shared by every chart and device that asks. The browser
// asks every 5 minutes while in sight (lib/chart/gexFeed). KV: the sign-in only. Owner only, flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { NotConnected, api, quote, tsConfigured } from '@/lib/broker/tradestation';
import { readChain } from '@/lib/broker/optionChain';
import { optFlow, type Flow } from '@/lib/chart/optFlow';
import type { OptRow } from '@/lib/broker/options';
import { computeGex, pickExpiries, type GexContract, type GexResult } from '@/lib/chart/gex';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const KEEP_MS = 4 * 60_000, NEAR = 40, CHAIN_MS = 6000, AT_ONCE = 5;
type Out = { s: string; at: number; none?: true; flow?: Flow } & Partial<GexResult>;
const kept = new Map<string, Out>(), busy = new Map<string, Promise<Out>>();

async function build(s: string): Promise<Out> {
  const from = Date.now(), today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const [q, x] = await Promise.all([quote(s), api<{ Expirations?: unknown }>(`/marketdata/options/expirations/${encodeURIComponent(s)}`)]);
  const spot = q.last ?? (q.bid && q.ask ? (q.bid + q.ask) / 2 : null), days = pickExpiries(x.Expirations, today);
  if (!days.length) return { s, at: from, none: true };
  if (!spot) throw new Error('no price');
  const chain: GexContract[] = [], got: string[] = [], rows: { exp: string; r: OptRow }[] = [];
  let error: string | null = null;
  const left = [...days];
  const reader = async () => {
    for (let exp = left.shift(); exp; exp = left.shift()) {
      const t = Date.now();
      let r = await readChain(s, exp, NEAR, CHAIN_MS);
      if (r.error && !r.rows.length) { await new Promise(ok => setTimeout(ok, 1000)); r = await readChain(s, exp, NEAR, CHAIN_MS); }   // refused: once more
      error ??= r.error;
      if (r.rows.length) got.push(`${exp}:${r.rows.length}:${Date.now() - t}ms`);
      for (const c of r.rows) rows.push({ exp, r: c });
      for (const c of r.rows) if (c.oi) chain.push({ strike: c.strike, call: c.type === 'call', exp, oi: c.oi, gamma: c.gamma ?? 0, iv: c.iv ?? 0 });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, reader));
  const g = computeGex(chain, spot, Date.now());
  console.log('[ts/gex]', s, JSON.stringify({ ...g, net: Math.round(g.net), got, error, ms: Date.now() - from }));
  if (!g.n) throw new Error(error ?? 'no open interest came');
  const at = Date.now(), flow = optFlow(rows);   // what is "new" is worked out in the browser (lib/chart/gexFeed)
  console.log('[ts/flow]', s, JSON.stringify({ calls: flow.calls, puts: flow.puts, top: flow.rows.slice(0, 4).map(x => `${x.strike}${x.call ? 'C' : 'P'} ${x.exp} $${x.usd} vol ${x.vol} oi ${x.oi}`) }));
  return { s, at, ...g, flow };
}

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z.]{0,7}$/.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: NO_STORE });
  if (!tsConfigured()) return NextResponse.json({ error: 'not TradeStation' }, { status: 404, headers: NO_STORE });
  const had = kept.get(s);
  if (had && Date.now() - had.at < KEEP_MS) return NextResponse.json(had, { headers: NO_STORE });
  try {
    let p = busy.get(s);
    if (!p) { p = build(s).finally(() => busy.delete(s)); busy.set(s, p); }
    const out = await p;
    kept.set(s, out);
    if (kept.size > 60) kept.delete(kept.keys().next().value!);
    return NextResponse.json(out, { headers: NO_STORE });
  } catch (e) {
    const why = e instanceof NotConnected ? 'TradeStation is not connected' : String((e as Error)?.message ?? e).slice(0, 200);
    console.warn('[ts/gex]', s, why);
    return NextResponse.json({ error: why }, { status: 502, headers: NO_STORE });
  }
}
