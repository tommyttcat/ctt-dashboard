/* lib/chart/turnWatch.ts — reversal pop-ups from the marks already on an open intraday chart (owner, 29 Dec 2026: "I want alerts of
 * these reversals too"). ChartPane finds them; components/chart/useDeskAlerts shows them. No fetches: the chart's own bars.
 *
 * Two steps: a BDRD dot (a turn from oversold / overbought), then the MACD Crossover's + the same way within 6 bars. A + with no dot
 * before it stays quiet (about 11 a day on 5m SOXL against 5 dots). Finished bars only, so a mark that vanishes never alerts.
 * NOT an edge: these dots were right about half the time in our test (bdrd-oversold.ts, 26 Dec 2026). */
export interface TurnEvent { id: string; s: string; tf: string; t: number; up: boolean; step: 'dot' | 'cross'; price: number; note: string }
export const TURN = { crossBars: 6, freshMs: 90_000, quietMs: 10 * 60_000 };
interface Dot { t: number; kind: 'BD' | 'RD'; price: number; visible: boolean }

/** Marks on the bar that has just finished. `cross`: the bar index of the latest + each way. */
export function turnsNow(s: string, tf: string, mins: number, bars: { t: number; c: number }[], dots: Dot[], cross: { up: number; down: number }, now: number, freshMs = TURN.freshMs): TurnEvent[] {
  const ms = mins * 60_000;
  let k = bars.length - 2;   // the next bar has started, so this one's close is final
  while (k >= 0 && bars[k].t + ms > now) k--;
  if (k < 0 || now - (bars[k].t + ms) > freshMs) return [];
  const out: TurnEvent[] = [], b = bars[k], seen = dots.filter(d => d.visible);
  const add = (up: boolean, step: TurnEvent['step'], note: string) => out.push({ id: `turn|${s}|${tf}|${b.t}|${up ? 'up' : 'dn'}|${step}`, s, tf, t: b.t, up, step, price: b.c, note });
  for (const d of seen) {
    if (d.t !== b.t) continue;
    if (d.kind === 'BD') add(true, 'dot', `Turning up from oversold (blue dot), low $${d.price.toFixed(2)}`);
    else add(false, 'dot', `Turning down from overbought (red dot), high $${d.price.toFixed(2)}`);
  }
  for (const up of [true, false]) {
    if ((up ? cross.up : cross.down) !== k) continue;
    const from = bars[Math.max(0, k - TURN.crossBars)].t, last = seen.filter(d => d.t >= from && d.t <= b.t).at(-1);   // the latest dot must point the same way
    if (last && (last.kind === 'BD') === up) add(up, 'cross', up ? 'MACD crossed up (green +) after the blue dot' : 'MACD crossed down (red +) after the red dot');
  }
  return out;
}

/** Same ticker, same way, same step within ten minutes is one alert, however many charts show it. */
export function makeTurnGate() {
  const ids = new Set<string>(), last = new Map<string, number>();
  return (e: TurnEvent, now: number): boolean => {
    const k = `${e.s}|${e.up}|${e.step}`;
    if (ids.has(e.id)) return false;
    ids.add(e.id);
    if (now - (last.get(k) ?? 0) < TURN.quietMs) return false;
    last.set(k, now);
    return true;
  };
}

const gate = makeTurnGate(), bus = new EventTarget(), charted = new Map<string, number>();
/** An open 5-minute chart is already watching this ticker, so the Favorites sweep skips it. */
export const markCharted = (s: string, tf: string) => { if (tf === '5m') charted.set(s, Date.now()); };
export const isCharted = (s: string) => Date.now() - (charted.get(s) ?? 0) < 15_000;
/** Favorites the sweep asks about (components/chart/favorites sets it; at most 30, no crypto). */
let favs: string[] = [];
export const setTurnFavs = (f: string[]) => { favs = f; };
export const turnFavs = () => favs.filter(s => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s) && !/^(BTC|ETH|SOL|XRP|DOGE|LTC|AVAX|LINK|ADA)USD$/.test(s)).slice(0, 30);
export const noteTurns = (es: TurnEvent[]) => { for (const e of es) if (gate(e, Date.now())) bus.dispatchEvent(new CustomEvent('turn', { detail: e })); };
export const onTurn = (f: (e: TurnEvent) => void) => {
  const h = (x: Event) => f((x as CustomEvent<TurnEvent>).detail);
  bus.addEventListener('turn', h);
  return () => bus.removeEventListener('turn', h);
};
