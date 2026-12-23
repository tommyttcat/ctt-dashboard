/* lib/broker/optionChain.ts — one expiration of a ticker's option chain from TradeStation (server only; owner, 23 Dec 2026). The feed is a
 * stream: it is read until the whole chain has come, then closed at once, because TradeStation limits how many can be open. */
import { JsonObjects } from './streamParse';
import { slimOption, type OptRow } from './options';
import { NotConnected, openStream } from './tradestation';

/** Done at TradeStation's end-of-snapshot, or when no new contract has come for QUIET_MS; `maxMs` at the latest. */
const QUIET_MS = 1200;
export async function readChain(s: string, expiry: string, near: number, maxMs: number): Promise<{ rows: OptRow[]; error: string | null }> {
  const ac = new AbortController(), end = setTimeout(() => ac.abort(), maxMs), rows = new Map<string, OptRow>();
  let error: string | null = null, quiet: ReturnType<typeof setTimeout> | null = null;
  try {
    const up = await openStream(`/marketdata/stream/options/chains/${encodeURIComponent(s)}?expiration=${expiry}&strikeProximity=${near}&enableGreeks=true`, ac.signal);
    const rd = up.body!.getReader(), dec = new TextDecoder(), parse = new JsonObjects();
    read: for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      for (const o of parse.push(dec.decode(value, { stream: true }))) {
        const r = slimOption(o);
        if (r) {
          if (!rows.has(r.symbol)) { if (quiet) clearTimeout(quiet); quiet = setTimeout(() => ac.abort(), QUIET_MS); }
          rows.set(r.symbol, r);
        } else if (o.Error) { error = `${o.Error}${o.Message ? `: ${o.Message}` : ''}`.slice(0, 200); break read; }
        else if (o.StreamStatus === 'EndSnapshot') break read;
      }
    }
  } catch (e) {
    if (e instanceof NotConnected) throw e;
    if (!ac.signal.aborted) error = String((e as Error)?.message ?? e).slice(0, 200);
  } finally { clearTimeout(end); if (quiet) clearTimeout(quiet); ac.abort(); }
  return { rows: [...rows.values()], error };
}
