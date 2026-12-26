/* npx tsx scripts/backtest/bdrd-levels.ts bars.json tf — do BDRD's dots and levels work? tf = 5 | 15 | 45 | 65 | D.
 * bars.json = [["YYYY-MM-DD HH:MM:SS" ET, o, h, l, c], ...], regular-hours 5-minute bars. Signals come from lib/chart/bdrd itself.
 *
 * Rules fixed before the run (26 Dec 2026):
 *  LEVEL   BD = the signal bar's low, RD = its high. Price must first get 0.5 ATR away, then touch it within 20 bars. Held = it then
 *          moves 0.5 ATR back the right way before 0.5 ATR through (a bar doing both counts as failed; neither in 20 bars is left out).
 *          A bar of the timeframe closing through the level before the touch ends it.
 *  FAKE    the same signals with the level moved 0.3 ATR up and 0.3 ATR down, judged the same way. A real level must beat these.
 *  PLAIN   (added after the first run, as a stricter control) the low / high of ordinary bars with no dot, judged the same way: the fake
 *          levels are prices nobody traded at, a bar's low is one. Every 4th bar on 5m, else all.
 *  DOT     enter at the next 5-minute open, with the dot. Which comes first, 1 ATR for it or 1 ATR against it? Against the same race
 *          from every bar of that timeframe.
 *  TRADE   enter as above; out at the opposite dot, at a close through the level, or (intraday) at the day's close. Before costs.
 *  Splits: anything crossing an overnight jump over 50% is dropped. Ranges are bootstrapped by day (signals on a day are not independent). */
import { readFileSync } from 'node:fs';
import { aggregateIntraday, bdrdSignals, type TfBar } from '../../src/lib/chart/bdrd';
import { atr, type Bar } from '../../src/lib/chart/indicators';

const raw = (JSON.parse(readFileSync(process.argv[2], 'utf8')) as [string, number, number, number, number][]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
const tf = process.argv[3] === 'D' ? 'D' as const : Number(process.argv[3]);

/* ET wall time → ms, with the UTC offset looked up once a day. */
const off = new Map<string, number>();
const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false });
const ms = (s: string) => {
  const d = s.slice(0, 10);
  if (!off.has(d)) off.set(d, 17 - Number(hourFmt.format(new Date(`${d}T17:00:00Z`))));
  return Date.parse(`${s.replace(' ', 'T')}Z`) + off.get(d)! * 3600_000;
};
const m5: Bar[] = raw.map(r => ({ t: ms(r[0]), o: r[1], h: r[2], l: r[3], c: r[4], v: 1 }));
const dayOf = raw.map(r => r[0].slice(0, 10));
/* seg goes up at each split-sized jump; endOfDay = index of that day's last bar. */
const seg: number[] = [], endOfDay: number[] = new Array(m5.length);
for (let i = 0, s = 0; i < m5.length; i++) { if (i && Math.abs(Math.log(m5[i].o / m5[i - 1].c)) > Math.log(1.5)) s++; seg.push(s); }
for (let i = m5.length - 1, e = i; i >= 0; i--) { if (i < m5.length - 1 && dayOf[i] !== dayOf[i + 1]) e = i; endOfDay[i] = e; }

/* The timeframe's bars, each with the index of its last 5-minute bar. */
const bars: (Bar & { last: number })[] = [];
if (tf === 'D') {
  for (let i = 0; i < m5.length; i++) {
    const b = bars[bars.length - 1];
    if (b && dayOf[i] === dayOf[b.last]) { b.h = Math.max(b.h, m5[i].h); b.l = Math.min(b.l, m5[i].l); b.c = m5[i].c; b.last = i; } else bars.push({ ...m5[i], last: i });
  }
} else {
  const agg: Bar[] = tf === 5 ? m5 : aggregateIntraday(m5, 5, tf, { extendedHours: false });
  for (let k = 0, i = 0; k < agg.length; k++) {
    const end = tf === 5 ? agg[k].t + 300_000 : (agg[k] as TfBar).end;
    while (i + 1 < m5.length && m5[i + 1].t < end) i++;
    bars.push({ ...agg[k], last: i });
  }
}
const sig = bdrdSignals(bars, tf), A = atr(bars, 14);

type Day = Record<string, number>;
const days = new Map<string, Day>();
const add = (d: string, k: string, v: number) => { let x = days.get(d); if (!x) days.set(d, x = {}); x[k] = (x[k] ?? 0) + v; };

/** 1 the right way first, 0 the wrong way first, null neither. dir +1: up is right. */
function race(from: number, to: number, p: number, d: number, dir: number): 0 | 1 | null {
  for (let i = from; i <= to; i++) {
    if (seg[i] !== seg[from]) return null;
    if (dir > 0 ? m5[i].l <= p - d : m5[i].h >= p + d) return 0;
    if (dir > 0 ? m5[i].h >= p + d : m5[i].l <= p - d) return 1;
  }
  return null;
}
function level(k: number, L: number, a: number, dir: number): 0 | 1 | null {
  let away = false;
  for (let j = k + 1; j <= Math.min(k + 20, bars.length - 1); j++) {
    for (let i = bars[j - 1].last + 1; i <= bars[j].last; i++) {
      if (seg[i] !== seg[bars[k].last]) return null;
      const b = m5[i];
      if (away && (dir > 0 ? b.l <= L : b.h >= L)) {
        /* The touching bar itself can only prove a failure: where in it the touch came is unknown. */
        if (dir > 0 ? b.l <= L - 0.5 * a : b.h >= L + 0.5 * a) return 0;
        return race(i + 1, bars[Math.min(j + 20, bars.length - 1)].last, L, 0.5 * a, dir);
      }
      if (dir > 0 ? b.h >= L + 0.5 * a : b.l <= L - 0.5 * a) away = true;
    }
    if (dir > 0 ? bars[j].c < L : bars[j].c > L) return null;
  }
  return null;
}

for (let k = 30; k < bars.length - 1; k++) {
  const a = A[k], b = bars[k], i0 = b.last + 1, d = dayOf[b.last];
  if (a == null || !(a > 0) || i0 >= m5.length || seg[bars[k - 25].last] !== seg[i0]) continue;
  const intraday = tf !== 'D', end = Math.min(intraday && tf <= 15 ? endOfDay[b.last] : bars[Math.min(k + 20, bars.length - 1)].last, m5.length - 1);
  if (i0 > end) continue;
  for (const dir of [1, -1] as const) {
    const name = dir > 0 ? 'BD' : 'RD', on = dir > 0 ? sig.buy[k] : sig.sell[k];
    const r = race(i0, end, m5[i0].o, a, dir);
    if (r != null) { add(d, `${name} base n`, 1); add(d, `${name} base w`, r); if (on) { add(d, `${name} dot n`, 1); add(d, `${name} dot w`, r); } }
    if (!on) {
      if (tf !== 5 || k % 4 === 0) { const h = level(k, dir > 0 ? b.l : b.h, a, dir); if (h != null) { add(d, `${name} plain n`, 1); add(d, `${name} plain w`, h); } }
      continue;
    }
    add(d, `${name} signals`, 1);
    const L = dir > 0 ? b.l : b.h;
    const h = level(k, L, a, dir);
    if (h != null) { add(d, `${name} level n`, 1); add(d, `${name} level w`, h); }
    for (const s of [0.3, -0.3]) { const f = level(k, L + s * a, a, dir); if (f != null) { add(d, `${name} fake n`, 1); add(d, `${name} fake w`, f); } }
    let x = m5[end].c;
    if (intraday) x = m5[endOfDay[i0]].c;
    for (let j = k + 1; j < bars.length; j++) {
      if (seg[bars[j].last] !== seg[i0]) { x = NaN; break; }
      const out = (dir > 0 ? sig.sell[j] : sig.buy[j]) || (dir > 0 ? bars[j].c < L : bars[j].c > L);
      const eod = intraday && bars[j].last >= endOfDay[i0];
      if (out || eod) { x = bars[j].c; break; }
    }
    if (Number.isFinite(x)) { const ret = dir * (x / m5[i0].o - 1) * 100; add(d, `${name} trade n`, 1); add(d, `${name} trade w`, ret); }
  }
}

const list = [...days].sort((p, q) => (p[0] < q[0] ? -1 : 1));
const sum = (q: Day[], k: string) => q.reduce((s, x) => s + (x[k] ?? 0), 0);
const rate = (q: Day[], k: string) => sum(q, `${k} w`) / sum(q, `${k} n`);
let seed = 7; const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
function range(q: Day[], f: (q: Day[]) => number, mult: number) {
  const v: number[] = [];
  for (let b = 0; b < 300; b++) v.push(f(Array.from({ length: q.length }, () => q[Math.floor(rnd() * q.length)])));
  v.sort((x, y) => x - y);
  return `${(v[7] * mult).toFixed(mult > 1 ? 1 : 2)} to ${(v[292] * mult).toFixed(mult > 1 ? 1 : 2)}`;
}
const pc = (x: number) => `${(100 * x).toFixed(1)}%`;
console.log(`\n### ${process.argv[2].split('/').pop()} ${tf} · ${bars.length} bars`);
for (const name of ['BD', 'RD']) for (const [label, from, to] of [['all', '2012', '2027'], ['12-18', '2012', '2019'], ['19-22', '2019', '2023'], ['23-26', '2023', '2027'], ['2026', '2026', '2027']]) {
  const q = list.filter(x => x[0] >= from && x[0] < to).map(x => x[1]);
  if (!sum(q, `${name} signals`)) continue;
  console.log(`${name} ${label.padEnd(5)} dots ${sum(q, `${name} signals`)} | level held ${pc(rate(q, `${name} level`))} (n${sum(q, `${name} level n`)}) fake ${pc(rate(q, `${name} fake`))} diff [${range(q, z => rate(z, `${name} level`) - rate(z, `${name} fake`), 100)}] plain ${pc(rate(q, `${name} plain`))} diff [${range(q, z => rate(z, `${name} level`) - rate(z, `${name} plain`), 100)}] | dot ${pc(rate(q, `${name} dot`))} any bar ${pc(rate(q, `${name} base`))} diff [${range(q, z => rate(z, `${name} dot`) - rate(z, `${name} base`), 100)}] | trade ${rate(q, `${name} trade`).toFixed(3)}% [${range(q, z => rate(z, `${name} trade`), 1)}]`);
}
