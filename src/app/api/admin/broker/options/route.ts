// app/api/admin/broker/options/route.ts — does the owner's TradeStation account get live options through the API (owner, 22 Dec 2026:
// "build it"), with the open interest and gamma GEX needs (23 Dec 2026)? Admin only, read only: the expiries, one chain stream for the nearest expiry open 6 s at most, then one quote for
// TradeStation's own delayed flag. No orders, no polling; runs only on a press. KV only for the usual sign-in.

import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { JsonObjects } from '@/lib/broker/streamParse';
import { NotConnected, api, openStream, tsConfigured, tsEnv } from '@/lib/broker/tradestation';
import { gexReady, nextExpiry, optionsVerdict, slimOption, type OptCheck, type OptRow } from '@/lib/broker/options';

export const dynamic = 'force-dynamic';
export const maxDuration = 45;
const OPEN_MS = 6_000, NEAR = 25;   // strikes each side of the price

async function chain(path: string): Promise<{ rows: OptRow[]; error: string | null }> {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), OPEN_MS), rows = new Map<string, OptRow>();
  let error: string | null = null;
  try {
    const rd = (await openStream(path, ac.signal)).body!.getReader(), dec = new TextDecoder(), parse = new JsonObjects();
    while (!error) {
      const { done, value } = await rd.read();
      if (done) break;
      for (const o of parse.push(dec.decode(value, { stream: true }))) {
        const r = slimOption(o);
        if (r) rows.set(r.symbol, r);
        else if (o.Error) error = `${o.Error}${o.Message ? `: ${o.Message}` : ''}`.slice(0, 200);
      }
    }
  } catch (e) {
    if (e instanceof NotConnected) throw e;
    if (!ac.signal.aborted) error = String((e as Error)?.message ?? e).slice(0, 200);
  } finally { clearTimeout(timer); ac.abort(); }
  return { rows: [...rows.values()], error };
}

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  const s = (req.nextUrl.searchParams.get('s') || 'SOXL').trim().toUpperCase();
  if (!/^[A-Z][A-Z.]{0,7}$/.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: NO_STORE });
  const out: OptCheck & { env: string; sample: OptRow | null } = { symbol: s, env: tsEnv(), expiry: null, contracts: 0, quoted: 0, greeks: false, gexReady: 0, strikes: 0, delayed: null, error: null, sample: null };
  try {
    if (!tsConfigured()) throw new NotConnected();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    out.expiry = nextExpiry((await api<{ Expirations?: unknown }>(`/marketdata/options/expirations/${encodeURIComponent(s)}`)).Expirations, today);
    if (out.expiry) {
      const { rows, error } = await chain(`/marketdata/stream/options/chains/${encodeURIComponent(s)}?expiration=${out.expiry}&strikeProximity=${NEAR}&enableGreeks=true`);
      const priced = rows.filter(r => r.bid != null && r.ask != null && r.ask > 0);
      Object.assign(out, { contracts: rows.length, quoted: priced.length, greeks: priced.some(r => r.delta != null && r.delta !== 0), gexReady: gexReady(rows), strikes: new Set(rows.map(r => r.strike)).size, error, sample: [...priced].sort((a, b) => (b.oi ?? 0) - (a.oi ?? 0))[0] ?? rows[0] ?? null });
      if (out.sample) {
        const q = await api<{ Quotes?: { MarketFlags?: { IsDelayed?: unknown } }[] }>(`/marketdata/quotes/${encodeURIComponent(out.sample.symbol)}`).catch(() => null);
        const d = q?.Quotes?.[0]?.MarketFlags?.IsDelayed;
        out.delayed = d == null ? null : String(d) === 'true';
      }
    }
  } catch (e) { out.error = e instanceof NotConnected ? 'TradeStation is not connected.' : String((e as Error)?.message ?? 'check failed').slice(0, 200); }
  const verdict = optionsVerdict(out);
  console.log('[ts/options]', verdict, JSON.stringify(out));
  return NextResponse.json({ ...out, verdict }, { headers: NO_STORE });
}
