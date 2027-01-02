/* lib/voice/herald.ts — when Baxtor may speak first (owner, 2 Jan 2027: "Speaks up first"). Pure; VoiceDock on TapeDeck runs it with the computer's own voice.
 *
 *   - Never over a conversation: it waits for the end.
 *   - A price alert the owner set is always said, unless the wait passes 3 minutes. Anything else is dropped when it is over a minute old.
 *   - Anything but a price alert: 45 seconds apart, at most 8 in half an hour, and the same stock's news or control once in 10 minutes.
 *   - Squawk headlines have their own count, 15 seconds apart, so a busy broadcast never uses up the room for the others. */
import type { ControlState } from '../chart/controlFeed';

export type HeraldKind = 'price' | 'desk' | 'control' | 'news' | 'squawk';
export interface Said { id: string; kind: HeraldKind; s: string; text: string; at: number }
export const HERALD = { priceOld: 180_000, old: 60_000, gap: 45_000, span: 30 * 60_000, most: 8, same: 10 * 60_000, squawkGap: 15_000 } as const;
export interface HeraldState { queue: Said[]; told: Said[]; ids: string[] }
export const quietHerald = (): HeraldState => ({ queue: [], told: [], ids: [] });
export const hear = (h: HeraldState, x: Said): HeraldState => (h.ids.includes(x.id) ? h : { ...h, queue: [...h.queue, x], ids: [...h.ids, x.id].slice(-300) });

/** What to say now, and how long until it is worth asking again (null: nothing is waiting). `told.at` is when it was said. */
export function nextWords(h: HeraldState, now: number, busy: boolean): { state: HeraldState; say: Said[]; again: number | null } {
  const queue = h.queue.filter(x => now - x.at <= (x.kind === 'price' ? HERALD.priceOld : HERALD.old));
  if (busy || !queue.length) return { state: { ...h, queue }, say: [], again: null };   // the end of the conversation asks again
  const told = h.told.filter(x => now - x.at < HERALD.span), rest = told.filter(x => x.kind !== 'price' && x.kind !== 'squawk'), say = queue.filter(x => x.kind === 'price');
  let left = queue.filter(x => x.kind !== 'price' && x.kind !== 'squawk'), again: number | null = null;
  const again10 = (x: Said) => (x.kind === 'news' || x.kind === 'control') && rest.some(t => t.kind === x.kind && t.s === x.s && now - t.at < HERALD.same);
  left = left.filter(x => !again10(x));
  if (rest.length >= HERALD.most) left = [];
  else if (left.length) {
    const wait = Math.max(0, ...rest.map(t => t.at + HERALD.gap - now));
    if (wait > 0 || say.length) again = Math.max(wait, 5000);
    else { say.push(left[0]); left = left.slice(1); if (left.length) again = HERALD.gap; }
  }
  let squawk = queue.filter(x => x.kind === 'squawk');
  if (squawk.length) {
    const wait = Math.max(say.length ? 5000 : 0, ...told.filter(x => x.kind === 'squawk').map(t => t.at + HERALD.squawkGap - now));
    if (wait <= 0) { say.push(squawk[0]); squawk = squawk.slice(1); }
    if (squawk.length) again = Math.min(again ?? Infinity, wait > 0 ? wait : HERALD.squawkGap);
  }
  return { state: { ...h, queue: [...left, ...squawk], told: [...told, ...say.map(x => ({ ...x, at: now }))] }, say, again };
}

/** Control changing hands. The new side must hold for two reads in a row, a minute apart; "Even" in between changes nothing. The first side seen is not news. */
export interface FlipState { side: 'buyers' | 'sellers' | null; next: { side: 'buyers' | 'sellers'; at: number } | null }
export function flip(f: FlipState, c: Pick<ControlState, 'verdict' | 'today' | 'stale' | 'list'>): { state: FlipState; to: 'buyers' | 'sellers' | null } {
  const side = c.verdict?.side, at = c.list[c.list.length - 1]?.at ?? 0;
  if (!c.today || c.stale || !side || side === 'even') return { state: { ...f, next: null }, to: null };
  if (!f.side || side === f.side) return { state: { side, next: null }, to: null };
  if (f.next?.side !== side) return { state: { ...f, next: { side, at } }, to: null };
  return at > f.next.at ? { state: { side, next: null }, to: side } : { state: f, to: null };
}
