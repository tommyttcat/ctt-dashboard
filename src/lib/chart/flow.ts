/* lib/chart/flow.ts — Flow mode (owner, 2 Jan 2027, after a "Phantom Flow" advert: "I want to create a mode to see if this is useful or
 * not"). Our own rules: the advert gives none, and its gold chart is marked illustrative. Fixed before the test was run
 * (scripts/backtest/flow.ts) and not tuned since.
 *
 *   TREND   a trailing line 3 ATR(14) from the close that only moves with the trend. A candle that CLOSES through it flips the trend
 *           ("shift"); wicks are ignored.
 *   BREAK   the first close past the latest confirmed swing (5 bars either side) in the trend's direction after a shift.
 *   ZONES   the candle a break started from: demand = the lowest bar between the broken swing high and the break, from its low to the
 *           bottom of its body (0.25 to 1 ATR tall); supply is the mirror. Gone once a candle closes through it.
 *
 * The last bar is still forming unless told otherwise, so nothing here appears and then goes away. Nothing uses a later bar than the
 * one it is stamped with (`at`); a zone's box starts at its origin candle but was only known from `known`. */
import { atr, type Bar, type Num } from './indicators';

export const FLOW = { atrLen: 14, mult: 3, swing: 5, minZone: 0.25, maxZone: 1 } as const;
export interface FlowShift { i: number; up: boolean }
export interface FlowBreak { from: number; at: number; p: number; up: boolean }
/** origin: the candle it comes from; known: the break that made it; end: the bar that closed through it, null while it holds. */
export interface FlowZone { origin: number; known: number; end: number | null; lo: number; hi: number; demand: boolean }
export interface FlowResult { line: Num[]; dir: (1 | -1 | 0)[]; shifts: FlowShift[]; breaks: FlowBreak[]; zones: FlowZone[] }

export function flow(bars: Bar[], forming = true): FlowResult {
  const n = bars.length, a = atr(bars, FLOW.atrLen), line: Num[] = new Array(n).fill(null), dir: (1 | -1 | 0)[] = new Array(n).fill(0);
  const shifts: FlowShift[] = [], breaks: FlowBreak[] = [], zones: FlowZone[] = [], k = FLOW.swing;
  let d: 1 | -1 | 0 = 0, tr = 0, hiAt = -1, loAt = -1, hiUsed = true, loUsed = true, waiting = false, live: FlowZone[] = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i], at = a[i];
    if (at == null) continue;
    if (i === n - 1 && forming) { line[i] = d ? tr : null; dir[i] = d; break; }
    if (!d) { d = i > 0 && b.c < bars[0].c ? -1 : 1; tr = b.c - d * FLOW.mult * at; }
    else if (d > 0 ? b.c < tr : b.c > tr) { d = d > 0 ? -1 : 1; tr = b.c - d * FLOW.mult * at; shifts.push({ i, up: d > 0 }); waiting = true; }
    else tr = d > 0 ? Math.max(tr, b.c - FLOW.mult * at) : Math.min(tr, b.c + FLOW.mult * at);
    line[i] = tr; dir[i] = d;

    // Zones end on a close through them.
    live = live.filter(z => { if (z.demand ? b.c < z.lo : b.c > z.hi) z.end = i; return z.end == null; });

    // A swing at i-k is confirmed by this bar, never earlier.
    const s = i - k;
    if (s >= k) {
      let top = true, bot = true;
      for (let j = s - k; j <= i; j++) if (j !== s) { if (bars[j].h >= bars[s].h) top = false; if (bars[j].l <= bars[s].l) bot = false; }
      if (top) { hiAt = s; hiUsed = false; }
      if (bot) { loAt = s; loUsed = false; }
    }
    const up = !hiUsed && b.c > bars[hiAt].h, dn = !loUsed && b.c < bars[loAt].l;
    if (up) hiUsed = true;
    if (dn) loUsed = true;
    if (!waiting || !(d > 0 ? up : dn)) continue;
    waiting = false;
    const from = d > 0 ? hiAt : loAt;
    breaks.push({ from, at: i, p: d > 0 ? bars[from].h : bars[from].l, up: d > 0 });
    let o = from;
    for (let j = from; j <= i; j++) if (d > 0 ? bars[j].l < bars[o].l : bars[j].h > bars[o].h) o = j;
    const x = bars[o], t = (v: number) => Math.min(FLOW.maxZone * at, Math.max(FLOW.minZone * at, v));
    const z: FlowZone = d > 0 ? { origin: o, known: i, end: null, lo: x.l, hi: x.l + t(Math.min(x.o, x.c) - x.l), demand: true }
      : { origin: o, known: i, end: null, lo: x.h - t(x.h - Math.max(x.o, x.c)), hi: x.h, demand: false };
    zones.push(z); live.push(z);
  }
  return { line, dir, shifts, breaks, zones };
}

/** The live zones to draw: the nearest demand under the price and the nearest supply over it (a zone the price is inside counts). */
export function nearZones(r: FlowResult, price: number): FlowZone[] {
  const live = r.zones.filter(z => z.end == null);
  const dem = live.filter(z => z.demand && z.lo <= price).sort((x, y) => y.hi - x.hi)[0], sup = live.filter(z => !z.demand && z.hi >= price).sort((x, y) => x.lo - y.lo)[0];
  return [dem, sup].filter(z => z != null);
}
