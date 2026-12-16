/* Auto Smart STP (owner, 16 Dec 2026: "when an order is placed, can we also have the smart stop placed?"). After a Buy / Sell
   entry is accepted, each broker it went to is read until the fill shows (TradeStation positions lag 10 s+), then the same stop
   ⇧P would place goes on (lib/chart/smartStop planSmartStop, first-stop rules). Owner chose: an ADD to a position that already
   has a stop leaves that stop alone; a buy that covers a short / a sell that closes a long gets nothing. Reads are spaced
   (1.5 / 4 / 8 / 15 s) because Webull allows about 2 reads per 2 s and extra reads slow the next order. Untested on real orders. */
import { planSmartStop } from './smartStop';
import { readAccount, type BrokerId } from './brokerSel';

/* OFF unless switched on in this browser (owner, 16 Dec 2026: "i didnt want the auto stop" — their "leave it alone" meant no auto stop).
   New key, so the first build's default-on setting doesn't carry over. */
const KEY = 'ctt_auto_stp_v2';
export const autoStopOn = (): boolean => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const setAutoStop = (on: boolean) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage off */ } window.dispatchEvent(new Event('ctt-auto-stp')); };
export const subscribeAutoStop = (f: () => void) => { window.addEventListener('ctt-auto-stp', f); return () => window.removeEventListener('ctt-auto-stp', f); };

type Pos = { symbol: string; qty: number; avg?: number | null };
type Ord = { symbol: string; side: string; type: string; status?: string; stop?: number | null };
type Smart = Parameters<typeof planSmartStop>[0]['smart'];
export type AutoCtx = { smart: Smart; last: number; tf: string };

const WAITS = [1500, 2500, 4000, 7000];   // reads at about 1.5, 4, 8 and 15 s after the entry
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function autoSmartStop(o: {
  sym: string; side: 'buy' | 'sell'; brokers: BrokerId[];
  /** shares held at each broker before the entry, when known (unknown counts as flat) */
  pre: Partial<Record<BrokerId, number>>;
  /** the chart's Smart STP inputs for `sym` now, or null when the chart moved to another ticker */
  ctx: () => AutoCtx | null;
  send: (b: BrokerId, body: Record<string, unknown>) => Promise<{ ok: boolean; message: string }>;
  flash: (s: string) => void;
  tag: (b: BrokerId) => string;
  /** account read (tests pass their own) */
  read?: (b: BrokerId) => Promise<{ positions?: Pos[]; orders?: Ord[] } | null>;
  waits?: number[];
}): Promise<void> {
  const { sym, side, pre, tag } = o, dir = side === 'buy' ? 1 : -1;
  const stopSide = side === 'buy' ? 'long' as const : 'short' as const, exit = side === 'buy' ? 'sell' : 'buy';
  // Covering a short / selling out of a long is not an entry: no stop.
  let pending = o.brokers.filter(b => !((pre[b] ?? 0) * dir < 0));
  const notes: string[] = [];
  const read = o.read ?? ((b: BrokerId) => readAccount<{ positions?: Pos[]; orders?: Ord[] }>(b));
  for (const wait of o.waits ?? WAITS) {
    if (!pending.length) break;
    await pause(wait);
    const still: BrokerId[] = [];
    for (const b of pending) {
      const j = await read(b);
      if (!j) { still.push(b); continue; }
      const held = (j.positions ?? []).find(x => x.symbol === sym), q = held?.qty ?? 0;
      if (!(q * dir > 0) || Math.abs(q) <= Math.abs(pre[b] ?? 0)) { still.push(b); continue; }   // not filled yet
      const had = (j.orders ?? []).find(x => x.symbol === sym && x.side === exit && (x.type === 'stop' || x.type === 'stop_limit') && x.status !== 'pending_cancel');
      if (had) { notes.push(`${tag(b)}Auto STP: ${sym} already has a stop at ${had.stop?.toFixed(2) ?? '?'} — left alone`); continue; }
      const c = o.ctx();
      if (!c) { notes.push(`${tag(b)}Auto STP: chart moved off ${sym} — NO stop, press ⇧P on ${sym}`); continue; }
      const plan = planSmartStop({ smart: c.smart, side: stopSide, last: c.last, avg: held?.avg, had: null });
      if (!plan.ok) { notes.push(`${tag(b)}Auto STP: no stop for ${sym} (${plan.why}) — set one by hand`); continue; }
      const { r, kind } = plan;
      const res = await o.send(b, { symbol: sym, intent: 'sl', at: r.stop, price: c.last, smart: { side: r.side, names: [`auto · ${kind ? `${kind}: ` : ''}${r.names.join(' + ')}`], atrs: r.atrs, pct: r.pct, tf: c.tf, avg: held?.avg ?? null, qty: q } });
      notes.push(`${tag(b)}Auto STP: ${res.message}`);
    }
    pending = still;
  }
  for (const b of pending) notes.push(`${tag(b)}Auto STP: no ${sym} fill seen in 15 s — NO stop, press ⇧P once it fills`);
  if (notes.length) o.flash(notes.join('  ·  '));
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('ctt-broker-refresh'));
}
