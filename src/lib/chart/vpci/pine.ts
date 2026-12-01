/* lib/chart/vpci/pine.ts — NaN-based Pine helpers for the VPCI V12.3 port.
 *
 * The VPCI bar loop works on number[] with NaN standing for Pine's `na`. NaN gives the Pine rules
 * for free: every comparison with na is false, arithmetic with na is na, Math.max(na, x) is na.
 * (JS null would coerce to 0 in `x > null` and silently pass gates Pine fails.)
 * The moving averages delegate to ../indicators so the seeding matches the rest of the chart.
 */

import { sma, ema, rma, type Num } from '../indicators';

export type S = number[];

export const isNa = (x: number): boolean => Number.isNaN(x);
export const nz = (x: number, d = 0): number => (Number.isNaN(x) ? d : x);
export const toS = (a: Num[]): S => a.map(v => (v == null ? NaN : v));
export const toNum = (a: S): Num[] => a.map(v => (Number.isFinite(v) ? v : null));
/** s[i - k] (Pine `s[k]` on bar i); NaN outside the series. */
export const get = (s: S, i: number, k = 0): number => { const j = i - k; return j >= 0 && j < s.length ? s[j] : NaN; };
export const shiftS = (s: S, k: number): S => s.map((_, i) => get(s, i, k));

export const smaS = (s: S, len: number): S => toS(sma(toNum(s), len));
export const emaS = (s: S, len: number): S => toS(ema(toNum(s), len));
export const rmaS = (s: S, len: number): S => toS(rma(toNum(s), len));

/** Full-window reduction: NaN until `len` values exist, NaN when any value in the window is na. */
function windowed(s: S, len: number, f: (lo: number, hi: number) => number): S {
  const out: S = new Array(s.length).fill(NaN);
  if (len < 1) return out;
  for (let i = len - 1; i < s.length; i++) {
    let bad = false;
    for (let j = i - len + 1; j <= i; j++) if (Number.isNaN(s[j])) { bad = true; break; }
    if (!bad) out[i] = f(i - len + 1, i);
  }
  return out;
}

export const sumS = (s: S, len: number): S => windowed(s, len, (a, b) => { let t = 0; for (let j = a; j <= b; j++) t += s[j]; return t; });
export const highestS = (s: S, len: number): S => windowed(s, len, (a, b) => { let m = -Infinity; for (let j = a; j <= b; j++) if (s[j] > m) m = s[j]; return m; });
export const lowestS = (s: S, len: number): S => windowed(s, len, (a, b) => { let m = Infinity; for (let j = a; j <= b; j++) if (s[j] < m) m = s[j]; return m; });

/** ta.stdev, Pine's default biased (population) form. */
export const stdevS = (s: S, len: number): S => windowed(s, len, (a, b) => {
  let m = 0; for (let j = a; j <= b; j++) m += s[j]; m /= len;
  let v = 0; for (let j = a; j <= b; j++) v += (s[j] - m) ** 2;
  return Math.sqrt(v / len);
});

/** ta.linreg(src, len, 0): least-squares line over the window, value at the newest bar. */
export const linregS = (s: S, len: number): S => windowed(s, len, (a, b) => {
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let j = a; j <= b; j++) { const x = j - a; sx += x; sy += s[j]; sxy += x * s[j]; sxx += x * x; }
  const den = len * sxx - sx * sx;
  const slope = den === 0 ? 0 : (len * sxy - sx * sy) / den;
  const icpt = (sy - slope * sx) / len;
  return icpt + slope * (len - 1);
});

/** ta.roc: 100 * (src - src[len]) / src[len]. */
export const rocS = (s: S, len: number): S => s.map((v, i) => { const p = get(s, i, len); return 100 * (v - p) / p; });

/** ta.percentrank: % of the previous `len` values that are <= the current one. */
export const percentrankS = (s: S, len: number): S => s.map((v, i) => {
  if (i < len || Number.isNaN(v)) return NaN;
  let c = 0;
  for (let j = i - len; j < i; j++) { if (Number.isNaN(s[j])) return NaN; if (s[j] <= v) c++; }
  return (c / len) * 100;
});

/** ta.stoch(close, high, low, len); a zero range is na (Pine's x / 0). */
export function stochS(c: S, h: S, l: S, len: number): S {
  const hh = highestS(h, len), ll = lowestS(l, len);
  return c.map((v, i) => { const r = hh[i] - ll[i]; return r === 0 ? NaN : (100 * (v - ll[i])) / r; });
}

/** ta.rsi (Wilder): 100 when there are no losses, 0 when there are no gains. */
export function rsiS(src: S, len: number): S {
  const up = src.map((v, i) => Math.max(v - get(src, i, 1), 0));
  const dn = src.map((v, i) => Math.max(get(src, i, 1) - v, 0));
  // Math.max(NaN, 0) is NaN, so the first bar stays na like Pine.
  const u = rmaS(up, len), d = rmaS(dn, len);
  return u.map((x, i) => (Number.isNaN(x) || Number.isNaN(d[i]) ? NaN : d[i] === 0 ? 100 : x === 0 ? 0 : 100 - 100 / (1 + x / d[i])));
}

export const crossover = (a: S, b: S, i: number): boolean => a[i] > b[i] && get(a, i, 1) <= get(b, i, 1);
export const crossunder = (a: S, b: S, i: number): boolean => a[i] < b[i] && get(a, i, 1) >= get(b, i, 1);

/** ta.barssince: NaN until the condition has been true once. */
export function barssinceS(cond: boolean[]): S {
  let last = -1;
  return cond.map((c, i) => { if (c) last = i; return last < 0 ? NaN : i - last; });
}

/** ta.valuewhen(cond, src, 0). */
export function valuewhenS(cond: boolean[], src: S): S {
  let v = NaN;
  return cond.map((c, i) => { if (c) v = src[i]; return v; });
}

/** ta.pivothigh / ta.pivotlow(src, left, right): on bar i, the value of bar i-right when it is a
 *  strict extreme of the `left` bars before and `right` bars after it; NaN otherwise. */
export function pivotS(src: S, left: number, right: number, high: boolean): S {
  return src.map((_, i) => {
    const p = i - right;
    if (p - left < 0) return NaN;
    const v = src[p];
    if (Number.isNaN(v)) return NaN;
    for (let j = p - left; j <= i; j++) {
      if (j === p) continue;
      const x = src[j];
      if (Number.isNaN(x)) return NaN;
      if (high ? x >= v : x <= v) return NaN;
    }
    return v;
  });
}

/** ta.rising / ta.falling(src, len): src is above (below) every one of the previous `len` values. */
export function risingAt(s: S, i: number, len: number): boolean {
  for (let k = 1; k <= len; k++) if (!(s[i] > get(s, i, k))) return false;
  return true;
}
export function fallingAt(s: S, i: number, len: number): boolean {
  for (let k = 1; k <= len; k++) if (!(s[i] < get(s, i, k))) return false;
  return true;
}
