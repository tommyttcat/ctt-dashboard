// scripts/backtest/desk-swing.ts — do the Trading Desk's swing picks (lib/desk SWING_RULES, 29 Dec 2026) make money?
//
//   LONG=1 NODE_OPTIONS=--max-old-space-size=12288 npx tsx scripts/backtest/desk-swing.ts
//
// RULES — fixed 29 Dec 2026, before the first run. The shipped buildDesk picks; nothing is re-implemented here.
//   Every session's close: common stocks and ADRs (delisted ones included), rated 1-99 with the site's RS formula, stage, 21/50-day
//   averages, daily range, quiet volume and last failed bounce from the site's own functions, 20-day average dollars traded, real
//   (unadjusted) price. The market line uses QQQ against its 200-day and the share of stocks above their 40-day.
//   PICKS: the 3 or 4 names the Desk would show. ENTRY next open. EXIT at the close 5, 10 and 20 sessions later. 0.1% a side.
//   Second exit: sold at the next open after a close under the 21-day average ("the case is wrong under"), 20 sessions at most.
//   COMPARED WITH (same dates, same costs): QQQ; and SKIPPED = every other stock with RS 85+, $10+, $100M+ a day that the Desk
//   did not pick, equal weight, so "strong stocks went up" is not mistaken for picking skill.
//   ACCOUNT: ten equal sleeves, one started each session, each holding that day's picks for 10 sessions.
//   PASS: at 10 sessions the picks beat BOTH QQQ and SKIPPED on average in BOTH halves (2016-20, 2021-26), and the low end of a
//   90% interval (whole months redrawn 2,000 times) of the gain over QQQ is above zero.
//   NOT INCLUDED (no history on hand): the earnings-within-5-days rule, industry-group strength, sales growth, and which scan
//   list a name must be on. News is left out; a swing pick does not need any.
import { loadAdjusted, readDay } from './cache';
import { loadReference, refAt } from './reference';
import { buildDesk } from '@/lib/desk';
import { rawRsScore } from '@/lib/indicators/vcp';
import { swingFieldsOf } from '@/lib/scans/swingFields';
import { computeStageDetail } from '@/lib/indicators/stage';
import fs from 'node:fs';
/* ADDED AFTER THE FIRST RUN (29 Dec 2026), so exploratory: the first run failed and the loss sat in picks moving 8%+ a day.
   CAPS re-picks with wild names left out at several cut-offs in one pass; a cut-off that only works at 8 would be luck. */
const CAPS = [Infinity, 12, 10, 8, 7, 6, 5];

const c = loadAdjusted(), ref = loadReference(), { sessions, syms, O, H, C, V } = c, N = sessions.length, Q = c.idOf.get('QQQ')!, COST = 0.001;
const from = sessions.findIndex(x => x >= '2016-02-01'), end = N - 22;
const kind = new Map<string, boolean>();
const stock = (id: number, d: number) => { const k = `${id}|${sessions[d].slice(0, 4)}`; let v = kind.get(k); if (v == null) { const t = (refAt(ref, syms[id], sessions[d])?.type || '').toUpperCase(); kind.set(k, v = t === 'CS' || t === 'ADRC'); } return v; };
const ma = (id: number, d: number, n: number) => { let s = 0, k = 0; for (let j = d - n + 1; j <= d; j++) if (C[id][j] > 0) { s += C[id][j]; k++; } return k > n * 0.8 ? s / k : NaN; };
const gain = (id: number, d: number, h: number) => { const b = O[id][d + 1]; if (!(b > 0)) return NaN; let e = d + h; while (e > d + 1 && !(C[id][e] > 0)) e--; return C[id][e] > 0 ? (C[id][e] / b) * (1 - COST) ** 2 - 1 : NaN; };
const stopped = (id: number, d: number) => {
  const b = O[id][d + 1]; if (!(b > 0)) return NaN; let e = 0; { const bars = c.barsOf(id, d - 250, d); e = bars[0].c; for (const x of bars.slice(1)) e = x.c * (2 / 22) + e * (20 / 22); }
  for (let j = d + 1; j < d + 20; j++) { if (!(C[id][j] > 0)) continue; e = C[id][j] * (2 / 22) + e * (20 / 22); if (C[id][j] < e && O[id][j + 1] > 0) return (O[id][j + 1] / b) * (1 - COST) ** 2 - 1; }
  return gain(id, d, 20);
};
let breadth = 50;
const HS = [5, 10, 20] as const;
type Day = { d: number; picks: { t: string; id: number; rank: number }[]; pick: number[]; skip: number[]; qqq: number[]; stop: number };
const runs: Day[][] = CAPS.map(() => []);
for (let d = from; d < end; d++) {
  const raws: [number, number][] = []; let above = 0, counted = 0;
  for (let id = 0; id < syms.length; id++) {
    const p = C[id][d]; if (!(p >= 5) || !(V[id][d] >= 100_000) || !stock(id, d)) continue;
    const p63 = C[id][d - 63]; if (!(p63 > 0)) continue;
    const raw = rawRsScore({ p0: p, p63, p126: C[id][d - 126] || null, p189: C[id][d - 189] || null, p252: C[id][d - 252] || null }); if (raw == null) continue;
    raws.push([id, raw]);
    if (d % 5 === 0 || d === from) { const m = ma(id, d, 40); if (m > 0) { counted++; if (p > m) above++; } }
  }
  if (counted) breadth = (above / counted) * 100;
  raws.sort((a, b) => a[1] - b[1]);
  const real = new Map(readDay('unadj', sessions[d]).map(r => [r[0], r[4]]));
  const rows: Record<string, unknown>[] = [], pool: number[] = [];
  raws.forEach(([id], i) => {
    const rs = Math.max(1, Math.min(99, Math.ceil(((i + 1) / raws.length) * 99))); if (rs < 85) return;
    if (!((real.get(syms[id]) ?? 0) >= 10)) return;
    let dv = 0, v = 0; for (let j = d - 19; j <= d; j++) { dv += (C[id][j] || 0) * (V[id][j] || 0); v += V[id][j] || 0; } dv /= 20; if (dv < 100e6) return;
    pool.push(id);
    const bars = c.barsOf(id, d - 260, d), f = swingFieldsOf(bars); if (f.distToEma21 == null || f.distToEma21 <= 0 || !f.ema21Rising) return;
    const hi = Math.max(...bars.slice(-252).map(b => b.h)), prev = bars[bars.length - 2]?.c;
    rows.push({ ticker: syms[id], price: C[id][d], changePct: (C[id][d] / prev - 1) * 100, rsRating: rs, avgDollarVol: dv, avgVol: v / 20, vol: V[id][d], dVol: V[id][d] * C[id][d],
      stage: bars.length >= 210 ? computeStageDetail(bars.map(b => b.c)).label : '', pctOffHigh: (C[id][d] / hi - 1) * 100, dayHigh: H[id][d], dayLow: c.L[id][d], ...f });
  });
  const mean = (a: number[]) => { const b = a.filter(Number.isFinite); return b.length ? b.reduce((x, y) => x + y, 0) / b.length : NaN; };
  CAPS.forEach((cap, w) => {
  const desk = buildDesk({ scans: [{ src: 'swing', label: 'Swing', rows: rows.filter(r => (r.adrPct as number) < cap), tierOf: () => null }], catalysts: null, exposure: { qqq: C[Q][d], sma200: ma(Q, d, 200), breadth }, asOf: null, today: sessions[d] });
  const ids = desk.swing.map((x, rank) => ({ t: x.t, id: c.idOf.get(x.t)!, rank })), took = new Set(ids.map(x => x.id));
  runs[w].push({ d, picks: ids, pick: HS.map(h => mean(ids.map(x => gain(x.id, d, h)))), skip: HS.map(h => mean(pool.filter(x => !took.has(x)).map(x => gain(x, d, h)))), qqq: HS.map(h => gain(Q, d, h)), stop: mean(ids.map(x => stopped(x.id, d))) });
  });
  if (d % 500 === 0) console.error(sessions[d]);
}
fs.writeFileSync('../backtest-data/replay/desk_swing.json', JSON.stringify(runs[0].map(x => ({ ...x, d: sessions[x.d] }))));

runsReport();
function runsReport() { CAPS.forEach((cap, w) => { console.log(`\n=== moves under ${cap}% a day`); report(runs[w]); }); }
function report(days: Day[]) {
const got = days.filter(x => x.picks.length && Number.isFinite(x.pick[1])), P = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`, avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
console.log(`${days.length} sessions ${sessions[days[0].d]} to ${sessions[days[days.length - 1].d]}; picks on ${got.length}, ${avg(got.map(x => x.picks.length)).toFixed(1)} a day`);
const all = got.flatMap(x => x.picks.map(p => gain(p.id, x.d, 10))).filter(Number.isFinite); console.log(`single picks at 10 sessions: ${all.length}, up ${(100 * all.filter(x => x > 0).length / all.length).toFixed(0)}%, average ${P(avg(all))}, median ${P(all.sort((a, b) => a - b)[all.length >> 1])}`);
const show = (name: string, g: Day[]) => { if (g.length < 20) return console.log(name, 'too few days'); console.log(`${name.padEnd(16)} n=${String(g.length).padStart(4)}  ` + HS.map((h, i) => `${h}d: picks ${P(avg(g.map(x => x.pick[i])))} QQQ ${P(avg(g.map(x => x.qqq[i])))} skipped ${P(avg(g.filter(x => Number.isFinite(x.skip[i])).map(x => x.skip[i])))}`).join(' | ') + ` | 21-day exit ${P(avg(g.map(x => x.stop)))}`); };
const yr = (x: Day) => sessions[x.d].slice(0, 4), half = (a: string, b: string) => got.filter(x => yr(x) >= a && yr(x) <= b);
show('all', got); show('2016-20', half('2016', '2020')); show('2021-26', half('2021', '2026')); for (let y = 2016; y <= 2026; y++) show(String(y), half(String(y), String(y)));
const months = new Map<string, Day[]>(); for (const x of got) { const m = sessions[x.d].slice(0, 7); (months.get(m) ?? months.set(m, []).get(m)!).push(x); }
const boot = (f: (x: Day) => number) => { const g = [...months.values()].map(m => ({ s: m.reduce((a, x) => a + f(x), 0), n: m.length })), out: number[] = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 2000; i++) { let s = 0, n = 0; for (let k = 0; k < g.length; k++) { const m = g[Math.floor(rnd() * g.length)]; s += m.s; n += m.n; } out.push(s / n); } out.sort((a, b) => a - b); return [out[100], out[1900]]; };
const bq = boot(x => x.pick[1] - x.qqq[1]), bs = boot(x => x.pick[1] - (Number.isFinite(x.skip[1]) ? x.skip[1] : x.pick[1]));
console.log(`10d over QQQ ${P(avg(got.map(x => x.pick[1] - x.qqq[1])))} [${P(bq[0])}, ${P(bq[1])}]; over skipped [${P(bs[0])}, ${P(bs[1])}]`);
/* account: 10 sleeves, marked at each close */
const byD = new Map(days.map(x => [x.d, x]));
const acct = (a: number, z: number) => { let v = 1, q = 1, pk = 1, qp = 1, dd = 0, qd = 0; for (let j = a + 1; j < z; j++) { let r = 0; for (let k = 1; k <= 10; k++) { const x = byD.get(j - k); if (!x || !x.picks.length || j - k < a) continue; let s = 0; for (const p of x.picks) { const b = k === 1 ? O[p.id][j] : C[p.id][j - 1], e = C[p.id][j]; s += b > 0 && e > 0 ? e / b - 1 : 0; } r += (s / x.picks.length - (k === 1 || k === 10 ? COST : 0)) / 10; } v *= 1 + r; q *= C[Q][j] / C[Q][j - 1]; pk = Math.max(pk, v); qp = Math.max(qp, q); dd = Math.min(dd, v / pk - 1); qd = Math.min(qd, q / qp - 1); } return `account ${P(v - 1)} (worst drop ${P(dd)}) vs QQQ ${P(q - 1)} (${P(qd)})`; };
const mid = sessions.findIndex(x => x >= '2021-01-01'); console.log('2016-20', acct(from, mid)); console.log('2021-26', acct(mid, end));
const ok = [half('2016', '2020'), half('2021', '2026')].every(g => avg(g.map(x => x.pick[1])) > avg(g.map(x => x.qqq[1])) && avg(g.map(x => x.pick[1])) > avg(g.filter(x => Number.isFinite(x.skip[1])).map(x => x.skip[1]))) && bq[0] > 0;
console.log('VERDICT', ok ? 'PASS' : 'FAIL');
}
