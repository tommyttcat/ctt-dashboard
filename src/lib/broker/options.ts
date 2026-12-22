/* lib/broker/options.ts — TradeStation's option chain messages, slimmed (owner, 22 Dec 2026: "build it", the options check). Pure. */

const num = (v: unknown) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
export interface OptRow { symbol: string; type: 'call' | 'put'; strike: number; bid: number | null; ask: number | null; last: number | null; volume: number | null; oi: number | null; delta: number | null; iv: number | null }

/** One contract from a chain message; null for heartbeats, status and error messages. */
export function slimOption(o: Record<string, unknown>): OptRow | null {
  const leg = (Array.isArray(o.Legs) ? o.Legs[0] : null) as Record<string, unknown> | null, strike = num(leg?.StrikePrice), symbol = String(leg?.Symbol ?? '');
  if (!leg || strike == null || !symbol) return null;
  return { symbol, type: /put/i.test(String(leg.OptionType ?? '')) ? 'put' : 'call', strike, bid: num(o.Bid), ask: num(o.Ask), last: num(o.Last), volume: num(o.Volume), oi: num(o.DailyOpenInterest), delta: num(o.Delta), iv: num(o.ImpliedVolatility) };
}

/** The first expiry from `today` (YYYY-MM-DD) on. */
export function nextExpiry(rows: unknown, today: string): string | null {
  const days = (Array.isArray(rows) ? rows : []).map(r => String((r as { Date?: unknown })?.Date ?? '').slice(0, 10)).filter(d => /^\d{4}-\d\d-\d\d$/.test(d) && d >= today).sort();
  return days[0] ?? null;
}

export interface OptCheck { symbol: string; expiry: string | null; contracts: number; quoted: number; greeks: boolean; delayed: boolean | null; error: string | null }
/** What the check found, in one plain line. Live is only said when TradeStation itself says "not delayed". */
export function optionsVerdict(c: OptCheck): string {
  if (c.error && !c.quoted) return `${c.symbol}: no options data. ${c.error}`;
  if (!c.expiry) return `${c.symbol}: TradeStation lists no expiries.`;
  if (!c.contracts) return `${c.symbol}: expiries are listed, but no contracts arrived.`;
  if (!c.quoted) return `${c.symbol}: ${c.contracts} contracts arrived with no bid or ask. Try while the market is open.`;
  const what = `${c.quoted} contracts with prices for ${c.expiry}${c.greeks ? ', Greeks included' : ', no Greeks'}`;
  return c.delayed === false ? `${c.symbol}: options work, live. ${what}.` : c.delayed ? `${c.symbol}: options arrive but are DELAYED. ${what}.` : `${c.symbol}: options arrive, but TradeStation didn't say whether they are live or delayed. ${what}.`;
}
