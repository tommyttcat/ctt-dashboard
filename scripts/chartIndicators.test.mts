/* scripts/chartIndicators.test.mts — the CTT chart's Pine ports (lib/chart/indicators).
 *
 * Pins the Pine semantics the ports depend on (SMA-seeded EMA/RMA, Wilder ATR, full-window
 * highest/lowest) and the OR Levels / RMVE rules on small hand-made sessions.
 */

import { eq, near, ok, done } from './testkit.mts';
import {
  sma, ema, rma, atr, highest, etClock, emaClouds, sessionLevels, orLevels, levelLines,
  rmvSeries, rmeSeries, rmveRegime, OR_MINUTES, type Bar,
} from '../src/lib/chart/indicators.ts';

// ---- primitives ----
eq('sma warm-up', sma([1, 2, 3, 4], 3)[1], null);
near('sma value', sma([1, 2, 3, 4], 3)[3] as number, 3);
const e = ema([1, 2, 3, 4, 5], 3);
eq('ema seeded null', e[1], null);
near('ema seed = sma of first 3', e[2] as number, 2);
near('ema step', e[3] as number, 0.5 * 4 + 0.5 * 2);
near('rma step', rma([1, 2, 3, 6], 3)[3] as number, (1 / 3) * 6 + (2 / 3) * 2);
eq('highest needs a full window', highest([1, 5, 2], 3)[1], null);
eq('highest', highest([1, 5, 2], 3)[2], 5);

// ---- ET clock (EST in Dec: UTC-5) ----
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00-05:00`);
eq('et clock date', etClock(at('2026-12-01', '09:30')).date, '2026-12-01');
eq('et clock mins', etClock(at('2026-12-01', '09:30')).mins, 570);

// ---- a 5-minute session: pre-market, OR, breakout ----
const bar = (t: number, o: number, h: number, l: number, c: number, v = 1000): Bar => ({ t, o, h, l, c, v });
const day = '2026-12-01';
const bars: Bar[] = [
  bar(at(day, '08:00'), 100, 101, 99.5, 100.5),       // pre-market
  bar(at(day, '09:00'), 100.5, 102, 100, 101.8),      // PMH 102, PML 99.5
  bar(at(day, '09:30'), 102.5, 103, 102, 102.8, 5000),// OR bar (5-min OR): ORH 103 ORL 102, open 102.5
  bar(at(day, '09:35'), 102.8, 102.9, 102.1, 102.5),  // inside
  bar(at(day, '09:40'), 102.5, 103.6, 102.4, 103.5),  // first close above ORH -> ORB ↑
  bar(at(day, '09:45'), 103.5, 104, 103.4, 103.9),    // second close above: no repeat
];
const daily: Bar[] = [
  bar(at('2026-11-27', '00:00'), 98, 100, 97, 99),
  bar(at('2026-11-30', '00:00'), 99, 101, 98, 100),   // prior day: PDH 101 PDL 98 PDC 100
];
const s = sessionLevels(bars, 5).get(day)!;
eq('PMH', s.pmh, 102); eq('PML', s.pml, 99.5);
eq('ORH', s.orh, 103); eq('ORL', s.orl, 102); eq('RTH open', s.rthOpen, 102.5);
const r = orLevels(bars, daily, { orMinutes: 5 });   // the Pine's own default; the chart uses OR_MINUTES (15)
eq('today date', r.today?.date, day);
eq('PDH', r.today?.pdh, 101); eq('PDL', r.today?.pdl, 98); eq('PDC', r.today?.pdc, 100);
const orb = r.marks.filter(m => m.kind === 'ORB_UP');
eq('ORB ↑ fires once', orb.length, 1);
eq('ORB ↑ on the 9:40 bar', orb[0]?.t, at(day, '09:40'));
eq('no ORB ↓', r.marks.filter(m => m.kind === 'ORB_DN').length, 0);
// Gap above PDH & PDC, close above PMH on a 3x volume spike -> Break ↑ needs a volume spike: 9:30 bar
// has 5000 vs a 10-bar SMA that is not warm yet -> no baseline -> no break. Pin that it stays quiet.
eq('no Break ↑ without a volume baseline', r.marks.filter(m => m.kind === 'BREAK_UP').length, 0);

const lines = levelLines({ ...r.today!, atr: null });
ok('ORH line present', lines.some(l => l.name === 'ORH' && l.price === 103));
const merged = levelLines({ date: day, orh: 101, orl: 100, pmh: null, pml: null, rthOpen: null, pdh: 101, pdl: 98, pdc: 100, atr: null, orStart: null });
ok('equal prices merge', merged.some(l => l.name === 'ORH/PDH'));

// Exact 1-minute levels override the chart's own for that day.
const r2 = orLevels(bars, daily, {}, { date: day, orh: 102.95, orl: 102.2, pmh: 102.1, pml: 99.4, rthOpen: 102.5 });
eq('exact ORH used', r2.today?.orh, 102.95);
eq('exact PMH used', r2.today?.pmh, 102.1);

// Prior day when the daily feed has not stamped today yet: the last daily bar is the prior day.
const r3 = orLevels(bars, daily.slice(0, 1));
eq('prior day from last daily bar', r3.today?.pdh, 100);

// ---- EMA Clouds ----
const trend: Bar[] = Array.from({ length: 80 }, (_, i) => bar(i * 60000, 100 + i, 101 + i, 99 + i, 100.5 + i));
const clouds = emaClouds(trend);
eq('three clouds on by default', clouds.length, 3);
ok('uptrend: cloud 1 short >= long', (clouds[0].short[79] as number) >= (clouds[0].long[79] as number));
eq('cloud 3 long warm-up', clouds[2].long[48], null);
ok('cloud 3 long ready at 50', clouds[2].long[49] != null);

// ---- RMV / RME / RMVE ----
const rmv = rmvSeries(trend);
ok('rmv bounded', rmv.every(v => v == null || (v >= 0 && v <= 100)));
// Volatility collapses then explodes upward: squeeze, then BRK↑.
const coil: Bar[] = [];
let p = 100;
for (let i = 0; i < 400; i++) {
  const wide = i < 360 ? 2 : 0;   // RME needs 50 + 249 bars before it reads           // wide bars, then a tight coil
  if (i >= 396) { coil.push(bar(i, p, p + 6, p - 0.1, p + 5.8)); p += 5.8; continue; }
  coil.push(bar(i, p, p + 0.2 + wide, p - 0.2 - wide, p + 0.05)); p += 0.05;
}
const rme = rmeSeries(coil).rme;
ok('rme bounded', rme.every(v => v == null || (v >= -100.0001 && v <= 100.0001)));
const reg = rmveRegime(coil, rmvSeries(coil), rme);
ok('squeeze during the coil', reg[385].squeeze);
ok('a BRK↑ fires after the coil', reg.slice(390).some(x => x.regime === 'BRK↑'));

// The chart's opening range is the owner's TradingView setting: 15 minutes (1 Dec 2026).
eq('OR is 15 minutes by default', OR_MINUTES, 15);

done('chartIndicators');
