/* lib/voice/shapes.ts — the chart shapes trading books describe, found by measuring bars (owner, 2 Jan 2027: "pattern recognition etc"). Pure.
 * Turning points are moves of at least 2 average bar ranges (ATR); every rule is in those units, so it reads a $5 stock and a $500 one alike.
 * DESCRIPTION, NOT A SIGNAL: none of these shapes has been tested here, and the setups that were (VPCI's, channels) did about as well as chance. */
export interface B { t: number; o: number; h: number; l: number; c: number; v: number }
export interface Turn { i: number; p: number; hi: boolean }
/** `line`: bar and price at both ends, to draw it. `state`: forming, or which way it has closed out. */
export interface Shape { name: string; state: string; level: number | null; lines: [number, number, number, number][] }

export function atrOf(b: B[], n = 14): number {
  const from = Math.max(1, b.length - n); let s = 0;
  for (let i = from; i < b.length; i++) s += Math.max(b[i].h, b[i - 1].c) - Math.min(b[i].l, b[i - 1].c);
  return b.length > 1 ? s / (b.length - from) : 0;
}
/** Highs and lows in turn. The last one is the extreme so far of the move still running. */
export function turns(b: B[], step: number): Turn[] {
  const out: Turn[] = [];
  if (b.length < 3 || !(step > 0)) return out;
  let hi = 0, lo = 0, dir = 0;
  for (let i = 1; i < b.length; i++) {
    if (b[i].h > b[hi].h) hi = i;
    if (b[i].l < b[lo].l) lo = i;
    if (dir >= 0 && b[hi].h - b[i].l >= step && hi < i) { out.push({ i: hi, p: b[hi].h, hi: true }); dir = -1; lo = i; hi = i; }
    else if (dir <= 0 && b[i].h - b[lo].l >= step && lo < i) { out.push({ i: lo, p: b[lo].l, hi: false }); dir = 1; hi = i; lo = i; }
  }
  if (dir > 0) out.push({ i: hi, p: b[hi].h, hi: true }); else if (dir < 0) out.push({ i: lo, p: b[lo].l, hi: false });
  return out;
}
export function trendOf(t: Turn[]): 'up' | 'down' | 'sideways' {
  const H = t.filter(x => x.hi).slice(-2), L = t.filter(x => !x.hi).slice(-2);
  if (H.length < 2 || L.length < 2) return 'sideways';
  const a = Math.sign(H[1].p - H[0].p), b = Math.sign(L[1].p - L[0].p);
  return a > 0 && b > 0 ? 'up' : a < 0 && b < 0 ? 'down' : 'sideways';
}
function fit(p: Turn[]): { at: (i: number) => number; slope: number } {
  const n = p.length, mx = p.reduce((s, x) => s + x.i, 0) / n, my = p.reduce((s, x) => s + x.p, 0) / n, d = p.reduce((s, x) => s + (x.i - mx) ** 2, 0);
  const slope = d ? p.reduce((s, x) => s + (x.i - mx) * (x.p - my), 0) / d : 0;
  return { slope, at: i => my + slope * (i - mx) };
}
const OLD = 25;   // a shape whose last turn is older than this many bars is history

/** Shapes on the chart now, the clearest first, three at most. `b`: finished bars, oldest first. */
export function shapes(b: B[]): Shape[] {
  const atr = atrOf(b), n = b.length - 1, out: Shape[] = [];
  if (b.length < 30 || !(atr > 0)) return out;
  const t = turns(b, atr * 2), c = b[n].c, line = (x: Turn, y: Turn): [number, number, number, number] => [x.i, x.p, y.i, y.p];
  // ---- head and shoulders, then double tops and bottoms: the last turns, and the running one may sit after them ----
  for (const skip of [0, 1]) {
    const w = t.slice(0, t.length - skip), k5 = w.slice(-5), k3 = w.slice(-3), done = (top: boolean, neck: number) => (top ? c < neck : c > neck);
    if (k5.length === 5 && n - k5[4].i <= OLD && k5[4].i - k5[0].i <= 90) {
      const [a, x, h, y, z] = k5, top = a.hi, up = top ? 1 : -1, neck = y.p + ((y.p - x.p) / (y.i - x.i)) * (n - y.i);
      if ((h.p - a.p) * up >= atr && (h.p - z.p) * up >= atr && Math.abs(a.p - z.p) <= atr * 1.5 && Math.abs(x.p - y.p) <= atr * 2 && Math.abs(neck - y.p) <= atr * 2 && (c - h.p) * up < 0 && (c - z.p) * up < atr * 0.5) {
        out.push({ name: top ? 'head and shoulders top' : 'upside-down head and shoulders', state: done(top, neck) ? `finished: closed ${top ? 'below' : 'above'} the neckline` : 'forming: the neckline has not broken', level: neck, lines: [line(x, y), line(a, h), line(h, z)] });
        break;
      }
    }
    if (k3.length === 3 && n - k3[2].i <= OLD && k3[2].i - k3[0].i >= 5 && k3[2].i - k3[0].i <= 70) {
      const [a, m, z] = k3, top = a.hi, up = top ? 1 : -1;
      if (Math.abs(a.p - z.p) <= atr * 0.6 && Math.min((a.p - m.p) * up, (z.p - m.p) * up) >= atr * 3 && (c - Math[top ? 'max' : 'min'](a.p, z.p)) * up <= 0) {
        out.push({ name: top ? 'double top' : 'double bottom', state: done(top, m.p) ? `finished: closed ${top ? 'below' : 'above'} the middle turn` : 'forming: the middle turn has not broken', level: m.p, lines: [line(a, z)] });
        break;
      }
    }
  }
  // ---- flag: a fast run, then a small drift back ----
  for (const up of [1, -1]) {
    let e = -1;
    for (let i = Math.max(12, n - 18); i <= n; i++) if (e < 0 || (up > 0 ? b[i].h > b[e].h : b[i].l < b[e].l)) e = i;
    const rest = n - e; if (rest < 3 || rest > 15) continue;
    let s = e; for (let i = e - 1; i >= Math.max(0, e - 12); i--) if (up > 0 ? b[i].l < b[s].l : b[i].h > b[s].h) s = i;
    const tip = up > 0 ? b[e].h : b[e].l, foot = up > 0 ? b[s].l : b[s].h, pole = (tip - foot) * up, back = b.slice(e + 1), deep = up > 0 ? tip - Math.min(...back.map(x => x.l)) : Math.max(...back.map(x => x.h)) - tip;
    if (e > s && pole >= atr * 5 && deep >= pole * 0.1 && deep <= pole * 0.5) out.push({ name: up > 0 ? 'bull flag' : 'bear flag', state: `forming: ${rest} bars of rest, gave back ${Math.round((deep / pole) * 100)}% of the run`, level: tip, lines: [[s, foot, e, tip]] });
  }
  // ---- two lines: channel, range, triangle, wedge. Up to three highs and three lows; nine in ten closes must sit between them ----
  const near = t.slice(0, -1).filter(x => n - x.i <= 80), H = near.filter(x => x.hi).slice(-3), L = near.filter(x => !x.hi).slice(-3);
  if (H.length >= 2 && L.length >= 2) {
    const a = fit(H), z = fit(L), from = Math.min(H[0].i, L[0].i), to = Math.max(H[H.length - 1].i, L[L.length - 1].i), len = to - from, wide = a.at(from) - z.at(from), tight = a.at(n) - z.at(n);
    const held = b.slice(from, to + 1).filter((x, i) => x.c <= a.at(from + i) + atr * 0.5 && x.c >= z.at(from + i) - atr * 0.5).length / (len + 1);
    if (len >= 12 && wide > atr * 1.5 && tight > atr * 0.3 && held >= 0.9 && n - to <= OLD) {
      const way = (s: number) => (Math.abs(s * len) < atr ? 0 : Math.sign(s)), A = way(a.slope), Z = way(z.slope), close = tight < wide * 0.65;
      const name = close ? (A === 0 && Z > 0 ? 'ascending triangle' : A < 0 && Z === 0 ? 'descending triangle' : A < 0 && Z > 0 ? 'symmetrical triangle' : A > 0 && Z > 0 ? 'rising wedge' : A < 0 && Z < 0 ? 'falling wedge' : null)
        : tight > wide * 1.5 ? null : A === 0 && Z === 0 ? 'sideways range' : A > 0 && Z > 0 ? 'rising channel' : A < 0 && Z < 0 ? 'falling channel' : null;
      if (name) out.push({ name, state: c > a.at(n) ? 'closed above the top line' : c < z.at(n) ? 'closed below the bottom line' : `inside, ${Math.round(((c - z.at(n)) / tight) * 100)}% of the way up`, level: c > (a.at(n) + z.at(n)) / 2 ? a.at(n) : z.at(n), lines: [[from, a.at(from), n, a.at(n)], [from, z.at(from), n, z.at(n)]] });
    }
  }
  return out.slice(0, 3);
}
/** What the last finished candle is called, if anything. */
export function candle(b: B[]): string | null {
  const x = b[b.length - 1], y = b[b.length - 2], atr = atrOf(b);
  if (!x || !y || !(x.h > x.l)) return null;
  const all = x.h - x.l, body = Math.abs(x.c - x.o), top = x.h - Math.max(x.c, x.o), low = Math.min(x.c, x.o) - x.l, was = y.c - y.o;
  if (all >= atr * 0.5) {
    if (x.c > x.o && was < 0 && x.c >= y.o && x.o <= y.c) return 'bullish engulfing';
    if (x.c < x.o && was > 0 && x.c <= y.o && x.o >= y.c) return 'bearish engulfing';
    if (low >= body * 2 && low >= all * 0.6 && top <= all * 0.15) return 'hammer (long lower wick)';
    if (top >= body * 2 && top >= all * 0.6 && low <= all * 0.15) return 'shooting star (long upper wick)';
    if (body <= all * 0.1) return 'doji (open and close nearly equal)';
  }
  return x.h <= y.h && x.l >= y.l ? 'inside bar' : x.h > y.h && x.l < y.l ? 'outside bar' : null;
}
