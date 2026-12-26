/* scripts/bdrd.test.mts — CTT - BDRD Full V1.4 port (lib/chart/bdrd).
 *
 * Hand-built bar sequences pin: where BD / RD fire (checked against a naive re-derivation of the
 * Pine rule), level breaks on a close through, no repaint from a still-forming higher-TF bar,
 * session-anchored 45m / 65m aggregation, and graceful handling of empty / short inputs.
 */

import { existsSync, readFileSync } from 'node:fs';
import { eq, near, ok, done } from './testkit.mts';
import { bdrd, bdrdSignals, aggregateIntraday, weeklyFromDaily, fmtTf } from '../src/lib/chart/bdrd.ts';
import type { Bar } from '../src/lib/chart/indicators.ts';

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00-05:00`);   // EST (Dec)
const M5 = 300000;
const DAY = '2026-12-01';

// ---- the rule, re-derived naively (no shared code with the library) ----
// %K   = SMA4( 100 * (close - lowest(low,10)) / (highest(high,10) - lowest(low,10)) )
// band = SMA10(%K) ± 1.0 × population stdev10(%K)
// BD   = %K[i] > lower[i] && %K[i-1] <= lower[i-1]   (crossover)   -> level = low[i]
// RD   = %K[i] < upper[i] && %K[i-1] >= upper[i-1]   (crossunder)  -> level = high[i]
function naive(bars: Bar[]) {
  const n = bars.length;
  const raw: (number | null)[] = bars.map((_, i) => {
    if (i < 9) return null;
    const w = bars.slice(i - 9, i + 1);
    const H = Math.max(...w.map(b => b.h)), L = Math.min(...w.map(b => b.l));
    return H === L ? null : (100 * (bars[i].c - L)) / (H - L);
  });
  const win = (a: (number | null)[], i: number, len: number) => {
    if (i < len - 1) return null;
    const w = a.slice(i - len + 1, i + 1);
    return w.some(x => x == null) ? null : (w as number[]);
  };
  const k = raw.map((_, i) => { const w = win(raw, i, 4); return w ? w.reduce((s, x) => s + x, 0) / 4 : null; });
  const band = k.map((_, i) => {
    const w = win(k, i, 10);
    if (!w) return null;
    const m = w.reduce((s, x) => s + x, 0) / 10;
    const sd = Math.sqrt(w.reduce((s, x) => s + (x - m) ** 2, 0) / 10);
    return { up: m + sd, lo: m - sd };
  });
  const buy: number[] = [], sell: number[] = [];
  for (let i = 1; i < n; i++) {
    const k0 = k[i], k1 = k[i - 1], b0 = band[i], b1 = band[i - 1];
    if (k0 == null || k1 == null || !b0 || !b1) continue;
    if (k0 > b0.lo && k1 <= b1.lo) buy.push(i);
    if (k0 < b0.up && k1 >= b1.up) sell.push(i);
  }
  return { buy, sell };
}

// ---- sequence A (5m chart, 9:30 start): 30 bars up closing on the high (stoch pinned at 100,
// band collapses to 100), one down bar, 25 bars down closing on the low, one up bar, 4 flat. ----
function seqA(): Bar[] {
  const t0 = at(DAY, '09:30');
  const bars: Bar[] = [];
  const push = (o: number, h: number, l: number, c: number) => bars.push({ t: t0 + bars.length * M5, o, h, l, c, v: 1000 });
  let p = 100;
  for (let i = 0; i < 30; i++) { const o = p; p += 1; push(o, p, o - 0.2, p); }
  { const o = p; push(o, o + 0.1, o - 3, o - 2.5); p = o - 2.5; }         // index 30: the turn down
  for (let i = 0; i < 25; i++) { const o = p; p -= 1; push(o, o + 0.2, p, p); }
  { const o = p; push(o, o + 3, o - 0.1, o + 2.5); p = o + 2.5; }         // index 56: the turn up
  for (let i = 0; i < 4; i++) { const o = p; push(o, o + 0.5, o - 0.5, o); }
  return bars;
}

const A = seqA();
const nv = naive(A);
const sA = bdrdSignals(A, 5);
eq('signals match the naive rule: BD bars', JSON.stringify(sA.buy.flatMap((b, i) => (b ? [i] : []))), JSON.stringify(nv.buy));
eq('signals match the naive rule: RD bars', JSON.stringify(sA.sell.flatMap((b, i) => (b ? [i] : []))), JSON.stringify(nv.sell));
// Bar 29: %K = 100 for 10+ bars so upper = 100 exactly; bar 30 drops %K below the widening band -> RD.
ok('RD on the first down bar after the pinned uptrend (bar 30)', sA.sell[30]);
eq('no RD before bar 30', sA.sell.slice(0, 30).some(Boolean), false);
near('upper band = 100 while %K is pinned', sA.upper[29] as number, 100);
// Bar 56: %K pinned at 0 at the lows (lower band 0), the first up bar lifts %K over it -> BD.
ok('BD on the first up bar after the pinned downtrend (bar 56)', sA.buy[56]);
// The fast fall also drops %K under the lower band and back over it mid-decline: an exhaustion BD
// at bar 39. That is the Pine rule too (the naive check above agrees).
ok('exhaustion BD mid-decline (bar 39)', sA.buy[39]);
// Oversold / overbought only (owner, 26 Dec 2026): the same dots, less those whose %K was not past 20 / 80 on the bar before the cross.
{
  const x = bdrdSignals(A, 5, { extreme: 20 }), k = (i: number) => sA.k[i - 1] as number;
  eq('extreme 20: BDs are exactly the oversold ones', JSON.stringify(x.buy), JSON.stringify(sA.buy.map((b, i) => b && k(i) <= 20)));
  eq('extreme 20: RDs are exactly the overbought ones', JSON.stringify(x.sell), JSON.stringify(sA.sell.map((s, i) => s && k(i) >= 80)));
  ok('extreme 20: keeps the turn up from the lows (bar 56)', x.buy[56]);
  ok('extreme 20: keeps the turn down from the highs (bar 30)', x.sell[30]);
  // A shallow dip in a strong move: %K never nears 20, so the BD is dropped.
  const up: Bar[] = [];
  for (let i = 0, p = 100; i < 80; i++) { const c = p + (i % 12 > 8 ? -0.7 : 1); up.push({ t: i * 300_000, o: p, h: Math.max(p, c) + 0.1, l: Math.min(p, c) - 0.1, c, v: 1 }); p = c; }
  ok('a dip in an uptrend gives a BD under the old rule', bdrdSignals(up, 5).buy.some(Boolean));
  ok('extreme 20: and none under the new one', !bdrdSignals(up, 5, { extreme: 20 }).buy.some(Boolean));
}

const rA = bdrd({ chart: A, chartTf: 5 });
const dot = (k: 'BD' | 'RD', i: number) => rA.baseDots.find(d => d.kind === k && d.t === A[i].t);
eq('RD dot price = signal bar high', dot('RD', 30)?.price, A[30].h);
eq('BD dot price = signal bar low', dot('BD', 56)?.price, A[56].l);
eq('signal companion: -1 after the RD', rA.series.signal[35], -1);
eq('signal companion: +1 after the BD', rA.series.signal[60], 1);
eq('signal companion: 0 before any signal', rA.series.signal[10], 0);
eq('latest signal', rA.signal, 1);
eq('bdLevel = latest BD low', rA.bdLevel, A[56].l);
eq('rdLevel = RD high', rA.rdLevel, A[30].h);
eq('bdLevel series falls back to close before any BD', rA.series.bdLevel[5], A[5].c);
eq('base TF name', rA.baseTf, '5');
// The bar-39 BD (low 118.5) is broken by bar 40, which closes at 118: history line 39 -> 40.
const h39 = rA.levels.find(l => l.scope === 'base' && !l.active && l.fromT === A[39].t);
eq('broken BD history line ends at the breaking bar', h39?.toT, A[40].t);
eq('…marked broken', h39?.endReason, 'broken');
const actBd = rA.levels.find(l => l.scope === 'base' && l.active && l.kind === 'BD');
ok('active BD tooltip starts as in the Pine', !!actBd?.tip.startsWith('Base Support (BD)\n102.40 · 4 bars old · '));
eq('active RD hidden: 23.9% away is beyond 8 × ATR', rA.levels.find(l => l.scope === 'base' && l.active && l.kind === 'RD')?.visible, false);

// ---- level break: closes AT the level do not break it; a close below does, once the bar is closed ----
{
  const lvl = A[56].l;                                   // 102.4
  const tail = (c: number, i: number): Bar => ({ t: A[A.length - 1].t + (i + 1) * M5, o: c + 0.2, h: c + 0.3, l: c - 0.3, c, v: 1000 });
  const atLevel = [...A, tail(lvl, 0)];
  const below = [...A, tail(lvl, 0), tail(lvl - 0.1, 1)];
  const bdOf = (r: ReturnType<typeof bdrd>) => r.levels.find(l => l.scope === 'base' && l.active && l.kind === 'BD');
  eq('close == level: not broken', bdOf(bdrd({ chart: atLevel, chartTf: 5, opts: { lastBarClosed: true } }))?.broken, false);
  eq('close below on the still-forming last bar: not broken yet', bdOf(bdrd({ chart: below, chartTf: 5 }))?.broken, false);
  const rb = bdrd({ chart: below, chartTf: 5, opts: { lastBarClosed: true } });
  eq('close below on a closed bar: broken', bdOf(rb)?.broken, true);
  eq('broken label carries ✕ (Mark mode)', bdOf(rb)?.label, '● BD ✕');
  const hist = rb.levels.find(l => l.scope === 'base' && !l.active && l.fromT === A[56].t);
  eq('history line runs signal -> breaking bar', hist?.toT, below[below.length - 1].t);
  eq('Hide mode hides the broken level', bdOf(bdrd({ chart: below, chartTf: 5, opts: { lastBarClosed: true, brokenMode: 'Hide' } }))?.visible, false);
  eq('companion keeps the broken level until replaced', rb.bdLevel, lvl);
  // A newer BD replaces an unbroken one: history line ends at the replacing bar, 'replaced'.
  const rep = rA.levels.find(l => l.scope === 'base' && !l.active && l.kind === 'BD' && l.endReason === 'replaced');
  eq('no replaced BD in sequence A (39 was broken first)', rep, undefined);
}

// ---- higher TF: no repaint. Sequence A again, but as 15m bars split into 5m bars (4:00 start,
// extended hours), so the 15m slot sees the RD on 15m bar 30 (11:30-11:45 ET). ----
const t15 = at(DAY, '04:00');
const fifteen = A.slice(0, 40).map((b, i) => ({ ...b, t: t15 + i * 3 * M5 }));
const split: Bar[] = [];
for (const b of fifteen) {
  const m = (b.o + b.c) / 2;
  split.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: m, v: 300 });
  split.push({ t: b.t + M5, o: m, h: m, l: m, c: m, v: 300 });
  split.push({ t: b.t + 2 * M5, o: m, h: Math.max(m, b.c), l: Math.min(m, b.c), c: b.c, v: 400 });
}
{
  const agg = aggregateIntraday(split, 5, 15);
  eq('15m rebuilt from 5m: count', agg.length, 40);
  eq('15m rebuilt: bar 30 high', agg[30].h, fifteen[30].h);
  ok('15m signal series has the RD on 15m bar 30', bdrdSignals(agg, 15).sell[30]);

  const r = bdrd({ chart: split, chartTf: 5, m5: split });
  const s15 = r.slots.find(s => s.tf === '15')!;
  eq('15 slot is a higher TF', s15.rel, 'higher');
  const rdAt = s15.sellEvent.flatMap((x, i) => (x ? [i] : []));
  eq('15m RD lands on the first 5m bar AFTER its 15m bar closes (bar 93 = 11:45)', JSON.stringify(rdAt), JSON.stringify([93]));
  eq('…not on the three 5m bars of the forming 15m bar', s15.sell.slice(90, 93).some(Boolean), false);
  eq('15m level = the 15m bar high', r.levels.find(l => l.scope === 'mtf' && l.tf === '15' && l.kind === 'RD')?.price, fifteen[30].h);

  // Truncate while the 15m bar is still forming: nothing yet, at any prefix up to its close.
  for (const p of [91, 92, 93]) {
    const rp = bdrd({ chart: split.slice(0, p), chartTf: 5, m5: split.slice(0, p) });
    eq(`prefix ${p}: no 15m RD while its bar forms`, rp.slots.find(s => s.tf === '15')!.sellEvent.some(Boolean), false);
    eq(`prefix ${p}: cluster row 15 state`, rp.cluster.find(c => c.tf === '15')?.state, 'none');
  }
  const r94 = bdrd({ chart: split.slice(0, 94), chartTf: 5, m5: split.slice(0, 94) });
  ok('prefix 94: RD appears on the first bar after the close', r94.slots.find(s => s.tf === '15')!.sellEvent[93]);
  eq('prefix 94: cluster row 15 state', r94.cluster.find(c => c.tf === '15')?.state, 'RD');

  // Every prefix agrees with the full run on every higher-TF slot (values never change later).
  let stable = true;
  for (let p = 1; p <= split.length; p++) {
    const rp = bdrd({ chart: split.slice(0, p), chartTf: 5, m5: split.slice(0, p) });
    for (const s of rp.slots) {
      if (s.rel !== 'higher') continue;
      const full = r.slots.find(x => x.tf === s.tf)!;
      for (const key of ['buy', 'sell', 'buyEvent', 'sellEvent', 'available'] as const) {
        if (JSON.stringify(s[key]) !== JSON.stringify(full[key].slice(0, p))) stable = false;
      }
    }
  }
  ok('no repaint: every prefix matches the full run on 15 / 45 / 65', stable);

  // Chart bars newer than the source data are unavailable, not guessed. A 60m chart cannot feed
  // 65m (9:30 grid), so the 65 slot comes from m5 alone; m5 stops at 12:00.
  const m5 = split.filter(b => b.t < at(DAY, '12:00'));
  const h60: Bar[] = [];
  for (let h = 9; h <= 15; h++) h60.push({ t: at(DAY, `${String(h).padStart(2, '0')}:30`), o: 100, h: 101, l: 99, c: 100, v: 1 });
  const s65 = bdrd({ chart: h60, chartTf: 60, m5 }).slots.find(s => s.tf === '1H5')!;
  eq('65 slot is higher than a 60m chart', s65.rel, 'higher');
  // 65m bars: 9:30, 10:35, 11:40 (closes 12:45). Data to 12:00 settles every bar up to 12:45.
  ok('65 slot known on the 12:30 bar (11:40 bar cannot have closed yet)', s65.available[3]);
  eq('65 slot unavailable from 13:30 (11:40 bar closed, but no data for it)', s65.available.slice(4).some(Boolean), false);
}

// ---- 45m / 65m aggregation is anchored at the 9:30 open, regular hours only ----
{
  const day5: Bar[] = [];
  for (let m = 240; m < 1200; m += 5) {
    const i = day5.length;
    day5.push({ t: at(DAY, '00:00') + m * 60000, o: 100 + i, h: 100.5 + i + (i % 7), l: 99.5 + i - (i % 3), c: 100.2 + i, v: 10 + i });
  }
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit' });
  const a45 = aggregateIntraday(day5, 5, 45);
  eq('45m starts', a45.map(b => hhmm(b.t)).join(' '), '09:30 10:15 11:00 11:45 12:30 13:15 14:00 14:45 15:30');
  eq('45m last bar cut at 16:00', hhmm(a45[a45.length - 1].end), '16:00');
  const k930 = day5.findIndex(b => hhmm(b.t) === '09:30');
  eq('45m first open = 9:30 5m open', a45[0].o, day5[k930].o);
  eq('45m first close = 10:10 5m close', a45[0].c, day5[k930 + 8].c);
  eq('45m first high = max of nine 5m bars', a45[0].h, Math.max(...day5.slice(k930, k930 + 9).map(b => b.h)));
  eq('45m first volume = sum of nine', a45[0].v, day5.slice(k930, k930 + 9).reduce((s, b) => s + b.v, 0));
  const a65 = aggregateIntraday(day5, 5, 65);
  eq('65m starts', a65.map(b => hhmm(b.t)).join(' '), '09:30 10:35 11:40 12:45 13:50 14:55');
  eq('65m last ends at 16:00', hhmm(a65[a65.length - 1].end), '16:00');
  eq('65m low = min of thirteen', a65[1].l, Math.min(...day5.slice(k930 + 13, k930 + 26).map(b => b.l)));
  eq('15m keeps pre/post (4:00-20:00 = 64 bars)', aggregateIntraday(day5, 5, 15).length, 64);
  eq('15m RTH only when extendedHours is off', aggregateIntraday(day5, 5, 15, { extendedHours: false }).length, 26);
  // A bucket the source has not finished is dropped.
  const to1550 = day5.filter(b => hhmm(b.t) < '15:50');
  eq('unfinished 15:30 45m bar dropped', aggregateIntraday(to1550, 5, 45).length, 8);
  eq('`now` drops a bucket that has not closed yet', aggregateIntraday(day5, 5, 45, { now: at(DAY, '15:59') }).length, 8);
  // 1m -> 45m equals 1m -> 5m -> 45m.
  const m1: Bar[] = [];
  for (let m = 570; m < 960; m++) { const i = m1.length; m1.push({ t: at(DAY, '00:00') + m * 60000, o: 50 + i * 0.1, h: 50.3 + i * 0.1 + (i % 11) * 0.05, l: 49.8 + i * 0.1 - (i % 5) * 0.04, c: 50.1 + i * 0.1, v: 5 }); }
  const via5 = aggregateIntraday(aggregateIntraday(m1, 1, 5), 5, 45);
  const direct = aggregateIntraday(m1, 1, 45);
  eq('1m->45m equals 1m->5m->45m', JSON.stringify(direct), JSON.stringify(via5));
  eq('2m from 1m', aggregateIntraday(m1, 1, 2).length, 195);
  eq('45 cannot be built from 2m-incompatible sources (60m)', aggregateIntraday(day5, 60, 45).length, 0);
  eq('fmtTf 65', fmtTf(65), '1H5');
  eq('fmtTf 60', fmtTf(60), '1H');
  eq('fmtTf 45', fmtTf(45), '45');
}

// ---- half days: the regular session ends at 13:00 (27 Nov 2026, day after Thanksgiving) ----
{
  const HD = '2026-11-27';
  const hd5: Bar[] = [];
  for (let m = 240; m < 1020; m += 5) { const i = hd5.length; hd5.push({ t: at(HD, '00:00') + m * 60000, o: 10 + i, h: 11 + i, l: 9 + i, c: 10.5 + i, v: 1 }); }
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit' });
  const a45 = aggregateIntraday(hd5, 5, 45);
  eq('half day 45m starts', a45.map(b => hhmm(b.t)).join(' '), '09:30 10:15 11:00 11:45 12:30');
  eq('half day 45m last bar cut at 13:00', hhmm(a45[a45.length - 1].end), '13:00');
  eq('half day 65m: 9:30 … 12:45 cut at 13:00', aggregateIntraday(hd5, 5, 65).map(b => `${hhmm(b.t)}-${hhmm(b.end)}`).join(' '), '09:30-10:35 10:35-11:40 11:40-12:45 12:45-13:00');
  eq('half day 15m RTH only: 14 bars', aggregateIntraday(hd5, 5, 15, { extendedHours: false }).length, 14);
  eq('half day 15m with pre/post: 4:00-17:00 = 52 bars', aggregateIntraday(hd5, 5, 15).length, 52);
}

// ---- a D chart reads regular-hours intrabars only (TradingView's daily session) ----
{
  // Sequence A's 15m pattern placed so its RD bar (15m bar 30) is 16:30 — after hours.
  const t9 = at(DAY, '09:00');
  const ext5: Bar[] = [];
  for (const [i, b] of A.slice(0, 40).entries()) {
    const m = (b.o + b.c) / 2, t = t9 + i * 3 * M5;
    ext5.push({ t, o: b.o, h: b.h, l: b.l, c: m, v: 300 }, { t: t + M5, o: m, h: m, l: m, c: m, v: 300 }, { t: t + 2 * M5, o: m, h: Math.max(m, b.c), l: Math.min(m, b.c), c: b.c, v: 400 });
  }
  const r5 = bdrd({ chart: ext5, chartTf: 5, m5: ext5 });
  ok('5m chart (pre/post on): 15m RD at 16:30 is read', r5.slots.find(s => s.tf === '15')!.sellEvent.some(Boolean));
  const dChart: Bar[] = [{ t: Date.parse(`${DAY}T00:00:00-05:00`), o: 100, h: 140, l: 99, c: 120, v: 1 }];
  const rD = bdrd({ chart: dChart, chartTf: 'D', m5: ext5 });
  const s15 = rD.slots.find(s => s.tf === '15')!;
  eq('D chart: 15 slot is lower', s15.rel, 'lower');
  eq('D chart: the after-hours 15m RD is not read', s15.sell[0], false);
  eq('D chart: cluster row 15 has no signal', rD.cluster.find(c => c.tf === '15')?.state, 'none');
}

// ---- daily / weekly slots: last CLOSED day / week only ----
{
  const daily: Bar[] = [];
  let d = Date.parse('2026-06-01T00:00:00-04:00');
  while (daily.length < 150) {
    const wd = new Date(d + 12 * 3600000).getUTCDay();
    if (wd >= 1 && wd <= 5) { const i = daily.length; const p = 100 + 10 * Math.sin(i / 6); daily.push({ t: d, o: p, h: p + 1 + (i % 4) * 0.3, l: p - 1 - (i % 3) * 0.2, c: p + 0.4 * Math.cos(i), v: 1e6 }); }
    d += 86400000;
  }
  const wk = weeklyFromDaily(daily);
  ok('weeks start on Monday', wk.every(w => new Date(`${w.key}T12:00:00Z`).getUTCDay() === 1));
  eq('a full week folds five days', wk[1].v, 5e6);
  const lastDay = daily[daily.length - 1];
  const chartDay = new Date(lastDay.t + 86400000 * (new Date(lastDay.t + 12 * 3600000).getUTCDay() === 5 ? 3 : 1));
  const cd = chartDay.toISOString().slice(0, 10);
  const chart: Bar[] = Array.from({ length: 30 }, (_, i) => ({ t: at(cd, '09:30') + i * M5, o: 100, h: 100.5 + (i % 3), l: 99.5 - (i % 2), c: 100 + (i % 5) * 0.1, v: 100 }));
  const r = bdrd({ chart, chartTf: 5, daily });
  const sD = r.slots.find(s => s.tf === 'D')!;
  ok('D slot built from daily', sD.built && sD.available[0]);
  const kD = bdrdSignals(daily, 'D').k;
  eq('D slot reads the prior closed day', sD.stochK[29], kD[kD.length - 1]);
  // A forming daily bar for the chart's own day is ignored.
  const withToday = [...daily, { t: Date.parse(`${cd}T00:00:00-05:00`), o: 1, h: 999, l: 0.5, c: 998, v: 1 }];
  eq('today\'s forming daily bar is not read', bdrd({ chart, chartTf: 5, daily: withToday }).slots.find(s => s.tf === 'D')!.stochK[29], kD[kD.length - 1]);
  ok('W slot built', r.slots.find(s => s.tf === 'W')!.built);
  eq('cluster has 8 rows', r.cluster.length, 8);
  eq('2m slot unavailable without m1', r.cluster.find(c => c.tf === '2')?.state, 'n/a');
  ok('GLB needs 52 completed weeks: none with 30 weeks of data', r.glb == null);
}

// ---- never throws on empty / short input; arrays aligned to the chart ----
for (const len of [0, 1, 5]) {
  for (const tf of [1, 5, 15, 60, 'D', 'W'] as const) {
    const chart: Bar[] = Array.from({ length: len }, (_, i) => ({ t: at(DAY, '09:30') + i * 60000 * (typeof tf === 'number' ? tf : 1440), o: 10, h: 11, l: 9, c: 10.5, v: 1 }));
    let threw = false;
    let r: ReturnType<typeof bdrd> | null = null;
    try {
      r = bdrd({ chart, chartTf: tf, m1: len ? chart.slice(0, 1) : [], m5: [], daily: chart.slice(0, 2) });
      bdrd({ chart, chartTf: tf });
    } catch { threw = true; }
    eq(`len ${len} tf ${tf}: no throw`, threw, false);
    if (!r) continue;
    const s = r.series;
    ok(`len ${len} tf ${tf}: series aligned`, [s.signal, s.bdLevel, s.rdLevel, s.bd, s.rd, s.buyAligned, s.sellAligned, s.mtfBuy, s.mtfSell, s.stochK].every(a => a.length === len));
    ok(`len ${len} tf ${tf}: slot series aligned`, r.slots.every(x => x.buy.length === len && x.available.length === len));
    eq(`len ${len} tf ${tf}: 8 cluster rows`, r.cluster.length, 8);
    eq(`len ${len} tf ${tf}: no signal`, r.signal, 0);
  }
}
eq('empty chart: bdLevel null', bdrd({ chart: [], chartTf: 5 }).bdLevel, null);

// ---- TradingView's own NVDA bars (30 Nov 2026), checked against the live BDRD Full V1.4 labels.
// The files are not in the repo: set BDRD_TV_DIR to a folder with nvda_1/5/D.json, else skipped. ----
{
  const dir = process.env.BDRD_TV_DIR ?? '/private/tmp/claude-501/-Users-thomas-Documents-CTT/60181d52-fe50-4dee-a6ac-110222f81d29/scratchpad/tvcmp';
  const files = ['nvda_1.json', 'nvda_5.json', 'nvda_D.json'].map(f => `${dir}/${f}`);
  if (files.every(f => existsSync(f))) {
    const load = (f: string): Bar[] => (JSON.parse(readFileSync(f, 'utf8')).bars as number[][]).map(r => ({ t: r[0] * 1000, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] ?? 0 }));
    const [m1, m5, daily] = files.map(load);
    const labels = (r: ReturnType<typeof bdrd>) => r.levels.filter(l => l.active && l.visible).map(l => `${l.label} ${+l.price.toFixed(2)}`).join(' | ');
    // TradingView, daily chart: ● GLB 243.37 | ● BD ✕ 156.93 | ● RD ✕ 159.7 | 2 BD 152.72 |
    //   2 • 5 • 15 • 45 RD 151.41 | 3 • 5 • 15 BD 149.96 | 3 RD 153.06
    const rD = bdrd({ chart: daily, chartTf: 'D', daily, m1, m5 });
    eq('TV NVDA daily labels', labels(rD), '● BD ✕ 156.93 | ● RD ✕ 159.7 | 2 BD 152.72 | 2 • 5 • 15 • 45 RD 151.41 | 3 • 5 • 15 BD 149.96 | 3 RD 153.06');
    eq('TV NVDA daily GLB', rD.glb?.visible ? rD.glb.price : null, 243.37);
    eq('TV NVDA daily: 15m RD comes from the 13:00 bar (half day before it)', rD.cluster.find(c => c.tf === '15')?.rdLevel, 151.8001);
    // TradingView, 5m chart: ● BD 151.76 | ● RD 152.89 | 2 BD ✕ 151.72 | 2 RD 152.27 | 3 BD 151.61 | 3 RD 152.58
    const r5 = bdrd({ chart: m5, chartTf: 5, daily, m1, m5 });
    eq('TV NVDA 5m labels', labels(r5), '● BD 151.76 | ● RD 152.89 | 2 BD ✕ 151.72 | 2 RD 152.27 | 3 BD 151.61 | 3 RD 152.58');
  } else {
    console.log('  (TradingView NVDA comparison skipped: files not found; set BDRD_TV_DIR)');
  }
}

done('bdrd');
