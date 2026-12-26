/* npx tsx scripts/backtest/bdrd-oversold.ts tf A.json [B.json ...] — do BDRD dots reverse when the stochastic is truly oversold / overbought?
 *
 * Rules fixed before the run (26 Dec 2026). A BD's depth is BDRD's own smoothed %K on the bar before the cross (an RD's is 100 minus it).
 * Groups: deep (10 or less), zone (20 or less, the usual oversold line, deep included), mid (over 20). Entry at the next 5-minute open.
 *  RACE   1 ATR the dot's way before 1 ATR against it, by the day's close on 5/15m, within 20 bars on 45m and up.
 *  TRADE  out at the opposite dot, a close through the dot candle's low / high, or the day's close (daily: no day-end exit). Before costs.
 * Controls: every candle; and candles just as oversold with no dot, which show whether the dot adds anything to being oversold.
 * PASS: zone dots at least 2 points better in the race than every candle, whole 95% range above zero, in both 2012-19 and 2020-26. */
import { bdrdSignals } from '../../src/lib/chart/bdrd';
import { atr } from '../../src/lib/chart/indicators';
import { Tally, count, load, mean, range, type Day, type TF } from './bars5';

const tf: TF = process.argv[2] === 'D' ? 'D' : Number(process.argv[2]), T = new Tally(), files = process.argv.slice(3), depths: number[] = [];
for (const file of files) {
  const { m5, day, seg, eod, build } = load(file), bars = build(tf), A = atr(bars, 14), n = bars.length, sig = bdrdSignals(bars, tf);
  const race = (from: number, to: number, p: number, d: number, dir: number): 0 | 1 | null => {
    for (let i = from; i <= to; i++) {
      if (seg[i] !== seg[from]) return null;
      if (dir > 0 ? m5[i].l <= p - d : m5[i].h >= p + d) return 0;
      if (dir > 0 ? m5[i].h >= p + d : m5[i].l <= p - d) return 1;
    }
    return null;
  };
  for (let k = 45; k < n - 1; k++) {
    const a = A[k], b = bars[k], i0 = b.last + 1, d = day[b.last], k1 = sig.k[k - 1];
    if (a == null || !(a > 0) || k1 == null || seg[bars[k - 40].last] !== seg[i0]) continue;
    const end = tf !== 'D' && tf <= 15 ? eod[b.last] : bars[Math.min(k + 20, n - 1)].last;
    if (i0 > end) continue;
    for (const dir of [1, -1]) {
      const on = dir > 0 ? sig.buy[k] : sig.sell[k], depth = dir > 0 ? k1 : 100 - k1, L = dir > 0 ? b.l : b.h, side = dir > 0 ? 'BD' : 'RD';
      const r = race(i0, end, m5[i0].o, a, dir);
      if (r != null) {
        T.add(d, 'every race', r);
        if (!on && depth <= 20) T.add(d, 'nodot race', r);
      }
      if (!on) continue;
      depths.push(depth);
      const groups = depth <= 20 ? ['zone', `${side} zone`, ...(depth <= 10 ? ['deep'] : [])] : ['mid'];
      if (r != null) for (const g of groups) T.add(d, `${g} race`, r);
      for (let j = k + 1; j < n; j++) {
        const close = tf !== 'D' && bars[j].last >= eod[i0];
        if (!close && !(dir > 0 ? sig.sell[j] || bars[j].c < L : sig.buy[j] || bars[j].c > L)) continue;
        if (seg[bars[j].last] === seg[i0]) for (const g of groups) T.add(d, `${g} trade`, dir * (bars[j].c / m5[i0].o - 1) * 100);
        break;
      }
    }
  }
}

const pc = (x: number) => (100 * x).toFixed(1);
const diff = (q: Day[], a: string, b: string) => { const f = (z: Day[]) => mean(z, a) - mean(z, b), [lo, hi] = range(q, f); return { ok: f(q) >= 0.02 && lo > 0, text: `${pc(f(q))} [${pc(lo)} to ${pc(hi)}]` }; };
depths.sort((x, y) => x - y);
const share = (x: number) => pc(depths.filter(d => d <= x).length / depths.length);
console.log(`\n### ${tf} · ${files.map(f => f.split('/').pop()!.split('_')[0]).join(' + ')} · ${depths.length} dots · oversold/overbought (20) ${share(20)}% · deep (10) ${share(10)}% · past the middle (50) ${pc(1 - depths.filter(d => d <= 50).length / depths.length)}% · median ${depths[depths.length >> 1].toFixed(0)}`);
const pass: boolean[] = [];
for (const [name, from, to] of [['12-19', '2012', '2020'], ['20-26', '2020', '2027'], ['2026', '2026', '2027']]) {
  const q = T.era(from, to), z = diff(q, 'zone race', 'every race');
  if (name !== '2026') pass.push(z.ok);
  const tr = (g: string) => `${mean(q, `${g} trade`).toFixed(3)}% [${range(q, y => mean(y, `${g} trade`)).map(x => x.toFixed(3)).join(' to ')}]`;
  console.log(`${name} every ${pc(mean(q, 'every race'))} | zone ${pc(mean(q, 'zone race'))} n${count(q, 'zone race')} (BD ${pc(mean(q, 'BD zone race'))} RD ${pc(mean(q, 'RD zone race'))}) vs every ${z.text} | same depth no dot ${pc(mean(q, 'nodot race'))} vs it ${diff(q, 'zone race', 'nodot race').text} | deep ${pc(mean(q, 'deep race'))} n${count(q, 'deep race')} | mid ${pc(mean(q, 'mid race'))} n${count(q, 'mid race')} | trade zone ${tr('zone')} mid ${tr('mid')}`);
}
console.log('PASS:', pass.every(Boolean));
