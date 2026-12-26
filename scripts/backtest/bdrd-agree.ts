/* npx tsx scripts/backtest/bdrd-agree.ts SOXL.json SOXS.json — do BDRD levels hold better where timeframes agree? Tickers pooled by day.
 *
 * Rules fixed before the run (26 Dec 2026). Timeframes 5 / 15 / 45 / 65 / D (2 and 3 need 1-minute bars; weekly has too few dots).
 * Each keeps its latest BD and RD until a closed bar of its own closes through it, as on the chart. After every 5-minute close they are
 * merged into zones the way lib/chart/bdrdZones does (0.15 daily ATR or 0.15% of price apart). A zone counts when price has been 0.2
 * daily ATR away from its near edge that day and then touches it, once a day per edge. Held = 0.2 daily ATR back before 0.2 through, by
 * the day's close (a touching bar that goes 0.2 through is a failure; neither is left out).
 * CONTROL: the same number of dots on each timeframe, dropped on random candles, through the same steps (3 draws).
 * PASS: zones of 2+ timeframes at least 2 points better than BOTH single-timeframe zones and random 2+ zones, whole 95% range above
 * zero, in both 2012-19 and 2020-26. */
import { bdrdSignals } from '../../src/lib/chart/bdrd';
import { atr } from '../../src/lib/chart/indicators';
import { Tally, count, load, mean, range, rnd, type Day, type TF } from './bars5';

const TFS: TF[] = [5, 15, 45, 65, 'D'], WEIGHT: Record<string, number> = { 5: 1.5, 15: 2, 45: 2.5, 65: 3, D: 4 }, T = new Tally();
type Ev = { from: number; price: number; broken: number };   // 5-minute indexes: known after `from`, gone after `broken`

for (const file of process.argv.slice(2)) {
  const { m5, day, seg, eod, build } = load(file), daily = build('D'), dA = atr(daily, 10), dAtr: (number | null)[] = [];
  daily.forEach((b, k) => { for (let i = dAtr.length; i <= b.last; i++) dAtr.push(k > 14 && seg[daily[k - 14].last] === seg[b.last] ? dA[k - 1] : null); });
  const sets = TFS.map(tf => { const bars = build(tf); return { bars, sig: bdrdSignals(bars, tf) }; });

  for (const run of ['real', 'random', 'random', 'random']) {
    const slots: { ev: Ev[]; dir: number; tf: string }[] = [];
    sets.forEach(({ bars, sig }, s) => {
      for (const dir of [1, -1]) {
        const on = dir > 0 ? sig.buy : sig.sell;
        let at = on.flatMap((x, k) => (x ? [k] : []));
        if (run === 'random') {
          const pick = new Set<number>();
          while (pick.size < at.length) { const k = 30 + Math.floor(rnd() * (bars.length - 30)); if (!on[k]) pick.add(k); }
          at = [...pick].sort((a, b) => a - b);
        }
        slots.push({ tf: String(TFS[s]), dir, ev: at.map((k, x) => {
          const price = dir > 0 ? bars[k].l : bars[k].h, stop = at[x + 1] ?? bars.length;
          let broken = Infinity;
          for (let j = k + 1; j < bars.length && j <= stop; j++) if (dir > 0 ? bars[j].c < price : bars[j].c > price) { broken = bars[j].last; break; }
          return { from: bars[k].last, price, broken };
        }) });
      }
    });
    const ptr = slots.map(() => -1);
    let seen = new Map<string, { far: number; done: boolean }>();
    for (let i = 0; i < m5.length - 1; i++) {
      slots.forEach((s, x) => { while (ptr[x] + 1 < s.ev.length && s.ev[ptr[x] + 1].from <= i) ptr[x]++; });
      if (i === 0 || day[i] !== day[i - 1]) seen = new Map();
      const a = dAtr[i], px = m5[i].c;
      if (a == null || eod[i] === i) continue;
      const live = slots.flatMap((s, x) => { const e = s.ev[ptr[x]]; return e && e.broken > i && seg[e.from] === seg[i] ? [{ p: e.price, tf: s.tf }] : []; });
      const tol = Math.max(a * 0.15, px * 0.0015);
      for (const side of [1, -1]) {
        const xs = live.filter(l => (side > 0 ? l.p <= px : l.p > px)).sort((p, q) => side * (q.p - p.p)), zones: { near: number; lo: number; hi: number; tfs: Set<string>; w: number }[] = [];
        for (const l of xs) {
          const z = zones.find(q => l.p >= q.lo - tol && l.p <= q.hi + tol);
          if (z) { z.lo = Math.min(z.lo, l.p); z.hi = Math.max(z.hi, l.p); z.tfs.add(l.tf); z.w += WEIGHT[l.tf]; } else zones.push({ near: l.p, lo: l.p, hi: l.p, tfs: new Set([l.tf]), w: WEIGHT[l.tf] });
        }
        const best = zones.reduce((m, z) => Math.max(m, z.w), 0);
        for (const z of zones) {
          const key = `${side}|${z.near}`, m = seen.get(key) ?? { far: 0, done: false }, x = m5[i + 1];
          m.far = Math.max(m.far, side * (px - z.near)); seen.set(key, m);
          if (m.done || m.far < 0.2 * a || (side > 0 ? x.l > z.near : x.h < z.near)) continue;
          m.done = true;
          const lose = z.near - side * 0.2 * a, win = z.near + side * 0.2 * a;
          let r: 0 | 1 | null = (side > 0 ? x.l <= lose : x.h >= lose) ? 0 : null;
          for (let j = i + 2; r == null && j <= eod[i]; j++) { if (side > 0 ? m5[j].l <= lose : m5[j].h >= lose) r = 0; else if (side > 0 ? m5[j].h >= win : m5[j].l <= win) r = 1; }
          if (r == null) continue;
          const n = z.tfs.size;
          T.add(day[i], `${run} ${n > 3 ? '4+' : n}`, r);
          if (n > 1) T.add(day[i], `${run} 2+`, r);
          if (z.tfs.has('D') && n > 1) T.add(day[i], `${run} D+`, r);
          if (z.w === best) T.add(day[i], `${run} strongest`, r);
        }
      }
    }
  }
}

const pc = (x: number) => (100 * x).toFixed(1);
const diff = (q: Day[], a: string, b: string) => { const f = (z: Day[]) => mean(z, a) - mean(z, b), [lo, hi] = range(q, f); return { ok: f(q) >= 0.02 && lo > 0, text: `${pc(f(q))} [${pc(lo)} to ${pc(hi)}]` }; };
const pass: boolean[] = [];
for (const [name, from, to] of [['12-19', '2012', '2020'], ['20-26', '2020', '2027'], ['2026', '2026', '2027']]) {
  const q = T.era(from, to);
  console.log(`\n${name}`);
  for (const k of ['1', '2', '3', '4+', '2+', 'D+', 'strongest']) console.log(`${k.padEnd(10)} BDRD ${pc(mean(q, `real ${k}`))}% (n${count(q, `real ${k}`)})  random ${pc(mean(q, `random ${k}`))}% (n${count(q, `random ${k}`)})  diff ${diff(q, `real ${k}`, `random ${k}`).text}`);
  const one = diff(q, 'real 2+', 'real 1'), ran = diff(q, 'real 2+', 'random 2+');
  console.log(`2+ minus single: ${one.text}`);
  if (name !== '2026') pass.push(one.ok && ran.ok);
}
console.log('\nPASS:', pass.every(Boolean));
