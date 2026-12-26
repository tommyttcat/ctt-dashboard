/* npx tsx scripts/backtest/bdrd-filters.ts tf SOXL.json SOXS.json — do BDRD's switched-off filters help? Tickers pooled by day.
 *
 * Rules fixed before the run (26 Dec 2026). LEVEL, DOT and TRADE are judged as in bdrd-levels.ts. Each filtered dot is compared with
 * ordinary candles that pass the SAME filter and have no dot; otherwise the filter's own trend would be credited to BDRD.
 * FOLLOW-UP (fixed after SOXL/SOXS, before these tickers were loaded): 45m with all four filters narrowly missed, 1 of 24 tries. It counts
 *       only if it passes the same rule on QQQ, TQQQ, NVDA, AMD, TSLA and AAPL pooled. SOXS volume is zero on many old bars (split
 *       adjustment), so volume and VWAP results are read from SOXL alone.
 * PASS: at least 2 points better than those candles, the whole 95% range above zero, in BOTH 2012-19 and 2020-26. */
import { bdrdSignals } from '../../src/lib/chart/bdrd';
import { atr, ema, sma } from '../../src/lib/chart/indicators';
import { Tally, count, load, mean, range, type Day } from './bars5';

const tf = Number(process.argv[2]), T = new Tally();
const VARS = ['none', 'trend', 'vwap', 'volume', 'candle', 'all'] as const;
const OPTS = { none: {}, trend: { useEmaFilter: true }, vwap: { useVwapFilter: true }, volume: { useVolFilter: true }, candle: { useCandleColor: true }, all: { useEmaFilter: true, useVwapFilter: true, useVolFilter: true, useCandleColor: true } };

for (const file of process.argv.slice(3)) {
  const { m5, day, seg, eod, build } = load(file), bars = build(tf), A = atr(bars, 14), n = bars.length;
  const E = ema(bars.map(b => b.c), 21), V = sma(bars.map(b => b.v), 20), W: number[] = [];
  for (let i = 0, pv = 0, vv = 0; i < n; i++) { const b = bars[i]; if (!i || day[b.last] !== day[bars[i - 1].last]) { pv = 0; vv = 0; } pv += ((b.h + b.l + b.c) / 3) * b.v; vv += b.v; W.push(vv > 0 ? pv / vv : NaN); }
  const ok = (v: typeof VARS[number], i: number, dir: number): boolean => {
    const b = bars[i], up = (x: number | null) => x != null && (dir > 0 ? b.c > x : b.c < x);
    return v === 'none' || (v === 'trend' ? up(E[i]) : v === 'vwap' ? up(W[i]) : v === 'volume' ? V[i] != null && b.v > V[i]! : v === 'candle' ? up(b.o) : VARS.slice(1, 5).every(x => ok(x, i, dir)));
  };
  const race = (from: number, to: number, p: number, d: number, dir: number): 0 | 1 | null => {
    for (let i = from; i <= to; i++) {
      if (seg[i] !== seg[from]) return null;
      if (dir > 0 ? m5[i].l <= p - d : m5[i].h >= p + d) return 0;
      if (dir > 0 ? m5[i].h >= p + d : m5[i].l <= p - d) return 1;
    }
    return null;
  };
  const level = (k: number, L: number, a: number, dir: number): 0 | 1 | null => {
    let away = false;
    for (let j = k + 1; j <= Math.min(k + 20, n - 1); j++) {
      for (let i = bars[j - 1].last + 1; i <= bars[j].last; i++) {
        if (seg[i] !== seg[bars[k].last]) return null;
        const b = m5[i];
        if (away && (dir > 0 ? b.l <= L : b.h >= L)) return (dir > 0 ? b.l <= L - 0.5 * a : b.h >= L + 0.5 * a) ? 0 : race(i + 1, bars[Math.min(j + 20, n - 1)].last, L, 0.5 * a, dir);
        if (dir > 0 ? b.h >= L + 0.5 * a : b.l <= L - 0.5 * a) away = true;
      }
      if (dir > 0 ? bars[j].c < L : bars[j].c > L) return null;
    }
    return null;
  };
  const sig = Object.fromEntries(VARS.map(v => [v, bdrdSignals(bars, tf, OPTS[v])]));
  for (let k = 45; k < n - 1; k++) {
    const a = A[k], b = bars[k], i0 = b.last + 1, d = day[b.last];
    if (a == null || !(a > 0) || seg[bars[k - 40].last] !== seg[i0]) continue;
    const end = tf <= 15 ? eod[b.last] : bars[Math.min(k + 20, n - 1)].last;
    for (const dir of [1, -1]) {
      const base = dir > 0 ? sig.none.buy[k] : sig.none.sell[k], L = dir > 0 ? b.l : b.h;
      const lv = base || tf > 5 || k % 4 === 0 ? level(k, L, a, dir) : null, r = i0 <= end ? race(i0, end, m5[i0].o, a, dir) : null;
      for (const v of VARS) {
        const pass = ok(v, k, dir), on = dir > 0 ? sig[v].buy[k] : sig[v].sell[k];
        if (on !== (base && pass)) throw new Error(`filter ${v} does not match BDRD's own at ${d}`);
        if (!pass) continue;
        const g = on ? 'dot' : 'plain';
        if (lv != null) T.add(d, `${v} level ${g}`, lv);
        if (r != null) T.add(d, `${v} race ${g}`, r);
        if (!on && tf < 45) continue;   // plain candles' trades: 45m and up only, for speed
        for (let j = k + 1; j < n; j++) {
          if ((dir > 0 ? sig[v].sell[j] || bars[j].c < L : sig[v].buy[j] || bars[j].c > L) || bars[j].last >= eod[i0]) {
            if (seg[bars[j].last] === seg[i0]) T.add(d, `${v} trade ${g}`, dir * (bars[j].c / m5[i0].o - 1) * 100);
            break;
          }
        }
      }
    }
  }
}

const pc = (x: number) => (100 * x).toFixed(1), cmp = (q: Day[], v: string, m: string) => {
  const f = (z: Day[]) => mean(z, `${v} ${m} dot`) - mean(z, `${v} ${m} plain`), [lo, hi] = range(q, f);
  return { ok: f(q) >= 0.02 && lo > 0, text: `${pc(mean(q, `${v} ${m} dot`))} vs ${pc(mean(q, `${v} ${m} plain`))} [${pc(lo)} to ${pc(hi)}] n${count(q, `${v} ${m} dot`)}` };
};
console.log(`\n### ${tf}m, ${process.argv.slice(3).map(f => f.split('/').pop()!.split('_')[0]).join(' + ')}`);
for (const v of VARS) {
  const eras = [T.era('2012', '2020'), T.era('2020', '2027')], res = eras.map(q => ({ l: cmp(q, v, 'level'), r: cmp(q, v, 'race'), t: range(q, z => mean(z, `${v} trade dot`)), m: mean(q, `${v} trade dot`), p: mean(q, `${v} trade plain`), n: range(q, z => mean(z, `${v} trade dot`) - mean(z, `${v} trade plain`)) }));
  res.forEach((x, i) => console.log(`${v.padEnd(7)}${i ? '20-26' : '12-19'} level ${x.l.text} | dot ${x.r.text} | trade ${x.m.toFixed(3)}% [${x.t.map(y => y.toFixed(3)).join(' to ')}] plain ${x.p.toFixed(3)}% diff [${x.n.map(y => y.toFixed(3)).join(' to ')}]`));
  console.log(`        PASS level: ${res.every(x => x.l.ok)}  dot: ${res.every(x => x.r.ok)}`);
}
