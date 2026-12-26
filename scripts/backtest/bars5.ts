/* scripts/backtest/bars5.ts — shared by the BDRD tests: regular-hours 5-minute bars from a file, timeframes built from them with
 * BDRD's own code, and day-by-day bootstrap ranges. File: [["YYYY-MM-DD HH:MM:SS" ET, o, h, l, c, v], ...]. */
import { readFileSync } from 'node:fs';
import { aggregateIntraday, type TfBar } from '../../src/lib/chart/bdrd';
import type { Bar } from '../../src/lib/chart/indicators';

export type TF = number | 'D';
export type LBar = Bar & { last: number };   // last: index of its final 5-minute bar

export function load(file: string) {
  const raw = (JSON.parse(readFileSync(file, 'utf8')) as [string, number, number, number, number, number?][]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const off = new Map<string, number>(), fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false });
  const ms = (s: string) => {
    const d = s.slice(0, 10);
    if (!off.has(d)) off.set(d, 17 - Number(fmt.format(new Date(`${d}T17:00:00Z`))));
    return Date.parse(`${s.replace(' ', 'T')}Z`) + off.get(d)! * 3600_000;
  };
  const m5: Bar[] = raw.map(r => ({ t: ms(r[0]), o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] ?? 1 })), day = raw.map(r => r[0].slice(0, 10));
  const seg: number[] = [], eod: number[] = new Array(m5.length);
  for (let i = 0, s = 0; i < m5.length; i++) { if (i && Math.abs(Math.log(m5[i].o / m5[i - 1].c)) > Math.log(1.5)) s++; seg.push(s); }   // split-sized jumps
  for (let i = m5.length - 1, e = i; i >= 0; i--) { if (i < m5.length - 1 && day[i] !== day[i + 1]) e = i; eod[i] = e; }
  const build = (tf: TF): LBar[] => {
    const out: LBar[] = [];
    if (tf === 'D') {
      for (let i = 0; i < m5.length; i++) {
        const b = out[out.length - 1];
        if (b && day[i] === day[b.last]) { b.h = Math.max(b.h, m5[i].h); b.l = Math.min(b.l, m5[i].l); b.c = m5[i].c; b.v += m5[i].v; b.last = i; } else out.push({ ...m5[i], last: i });
      }
      return out;
    }
    const agg: Bar[] = tf === 5 ? m5 : aggregateIntraday(m5, 5, tf, { extendedHours: false });
    for (let k = 0, i = 0; k < agg.length; k++) {
      const end = tf === 5 ? agg[k].t + 300_000 : (agg[k] as TfBar).end;
      while (i + 1 < m5.length && m5[i + 1].t < end) i++;
      out.push({ ...agg[k], last: i });
    }
    return out;
  };
  return { m5, day, seg, eod, build };
}

let seed = 7;
export const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
export type Day = Record<string, number>;
export class Tally {
  days = new Map<string, Day>();
  add(d: string, k: string, v: number) { let x = this.days.get(d); if (!x) this.days.set(d, x = {}); x[`${k} n`] = (x[`${k} n`] ?? 0) + 1; x[`${k} w`] = (x[`${k} w`] ?? 0) + v; }
  era(from: string, to: string) { return [...this.days].filter(x => x[0] >= from && x[0] < to).map(x => x[1]); }
}
export const count = (q: Day[], k: string) => q.reduce((s, x) => s + (x[`${k} n`] ?? 0), 0);
export const mean = (q: Day[], k: string) => q.reduce((s, x) => s + (x[`${k} w`] ?? 0), 0) / count(q, k);
/** 95% range of f over days drawn with replacement. */
export function range(q: Day[], f: (q: Day[]) => number, n = 200): [number, number] {
  const v = Array.from({ length: n }, () => f(Array.from({ length: q.length }, () => q[Math.floor(rnd() * q.length)]))).sort((a, b) => a - b);
  return [v[Math.floor(n * 0.025)], v[Math.ceil(n * 0.975) - 1]];
}
