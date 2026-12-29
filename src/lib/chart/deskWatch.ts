/* lib/chart/deskWatch.ts — the Trading Desk speaks up (owner, 29 Dec 2026). Pure; components/chart/useDeskAlerts runs it.
 *
 * A name is watched from the moment it is on the list until the end of the day, at the levels it had then, so a level that moves with
 * price cannot be "broken" every five minutes. Each event fires once a day a name. */
import type { Desk, DeskIdea } from '../desk';

export interface Watched { side: 'day' | 'swing'; hi: number | null; hiWhat: string; lo: number | null; loWhat: string; why: string }
export interface WatchState { date: string; names: Record<string, Watched>; fired: string[]; seeded: boolean }
export interface DeskEvent { id: string; t: string; note: string; good: boolean }
export const emptyWatch = (date: string): WatchState => ({ date, names: {}, fired: [], seeded: false });
const $ = (n: number) => `$${n.toFixed(2)}`, MAX = 14;
const short = (s: string) => (s.length > 110 ? `${s.slice(0, 107).trimEnd()}…` : s);
const watched = (i: DeskIdea): Watched => ({ side: i.side, hi: i.side === 'day' ? i.hi ?? null : i.overhead?.at ?? null, hiWhat: i.side === 'day' ? 'its high from earlier' : i.overhead?.what ?? '', lo: i.breaks?.at ?? null, loWhat: i.breaks?.what ?? '', why: i.why });

/** A fresh list: who is new and whose news changed. The day's first list is not news, so it only fills the watch. */
export function onList(s: WatchState, d: Pick<Desk, 'day' | 'swing'>, date: string): { state: WatchState; events: DeskEvent[] } {
  const st: WatchState = s.date === date ? { ...s, names: { ...s.names }, fired: [...s.fired] } : emptyWatch(date), events: DeskEvent[] = [];
  for (const i of [...d.day, ...d.swing]) {
    const had = st.names[i.t], w = watched(i);
    if (!had) {
      if (Object.keys(st.names).length >= MAX) continue;
      st.names[i.t] = w;
      if (st.seeded) events.push({ id: `${i.t}|new|${date}`, t: i.t, note: `New on the Desk (${i.side} trade). ${short(i.why)}`, good: true });
      continue;
    }
    /* A premarket name gets its real levels once the session has some. */
    if (had.side === 'day' && had.hi == null && w.hi != null) st.names[i.t] = { ...w, why: had.why };
    if (i.whyUrl && i.why !== had.why) { st.names[i.t] = { ...st.names[i.t], why: i.why }; events.push({ id: `${i.t}|news|${i.why.slice(0, 40)}`, t: i.t, note: `News: ${short(i.why)}`, good: true }); }
  }
  st.seeded = true;
  const out = events.filter(e => !st.fired.includes(e.id));
  st.fired.push(...out.map(e => e.id));
  return { state: st, events: out };
}

/** A price. 0.1% past the level, so a touch does not count. */
export function onPrice(s: WatchState, t: string, p: number): { state: WatchState; events: DeskEvent[] } {
  const w = s.names[t];
  if (!w || !(p > 0)) return { state: s, events: [] };
  const out: DeskEvent[] = [];
  if (w.hi != null && p > w.hi * 1.001) out.push({ id: `${t}|hi|${s.date}`, t, note: `Broke above ${$(w.hi)}, ${w.hiWhat}`, good: true });
  if (w.lo != null && p < w.lo * 0.999) out.push({ id: `${t}|lo|${s.date}`, t, note: `Fell under ${$(w.lo)}, ${w.loWhat}. The case is wrong`, good: false });
  const events = out.filter(e => !s.fired.includes(e.id));
  return events.length ? { state: { ...s, fired: [...s.fired, ...events.map(e => e.id)] }, events } : { state: s, events };
}
