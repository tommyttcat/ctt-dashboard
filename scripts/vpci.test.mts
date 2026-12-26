/* scripts/vpci.test.mts — CTT - VPCI V12.3 port (lib/chart/vpci).
 *
 * Hand-built daily / intraday sequences that pin the Pine rules quoted next to each check.
 *
 *   npx tsx scripts/vpci.test.mts
 */

import { bdrdSignals } from '../src/lib/chart/bdrd.ts';
import { existsSync, readFileSync } from 'node:fs';
import { eq, near, ok, done } from './testkit.mts';
import { vpci, type VpciResult } from '../src/lib/chart/vpci.ts';
import type { Bar } from '../src/lib/chart/indicators.ts';

const day0 = Date.parse('2025-01-06T00:00:00-05:00');
const D = (k: number) => day0 + k * 86400000;
const b = (k: number, o: number, h: number, l: number, c: number, v = 1e6): Bar => ({ t: D(k), o, h, l, c, v });
/* The Pine's rule: every dot. The chart's own default since 26 Dec 2026 is past 20 / 80 only, tested at the end. */
const run = (bars: Bar[], opts = {}) => vpci({ bars, chartTf: 'D', opts: { dotExtreme: 100, ...opts } });
const at = (r: VpciResult, bars: Bar[], k: number) => r.markers.filter(m => m.t === bars[k].t);
const mirror = (bs: Bar[]) => bs.map(x => ({ ...x, o: 200 - x.o, c: 200 - x.c, h: 200 - x.l, l: 200 - x.h }));

/** Zig-zag base: alternating wide / narrow sides so the RMV rank keeps moving (no long squeeze). */
const base = (len: number, p0 = 100): Bar[] => {
  const out: Bar[] = []; let p = p0;
  for (let k = 0; k < len; k++) {
    const up = k % 2 === 0, o = p, c = p + (up ? 0.3 : -0.25);
    out.push(b(k, o, Math.max(o, c) + (up ? 0.6 : 0.2), Math.min(o, c) - (up ? 0.2 : 0.6), c));
    p = c;
  }
  return out;
};
/** base(60) + `drop` bars falling 0.4 a day + one up bar of `jump`. */
const dipThenUp = (drop: number, jump: number, vol = 1e6): Bar[] => {
  const bs = base(60); let p = bs[bs.length - 1].c;
  for (let k = 60; k < 60 + drop; k++) { const o = p; p -= 0.4; bs.push(b(k, o, o + 0.3, p - 0.3, p)); }
  const o = p; bs.push(b(60 + drop, o, o + jump + 0.1, o - 0.1, o + jump, vol));
  return bs;
};

// ---- empty / short input, alignment --------------------------------------------------------
for (const len of [0, 1, 5]) {
  const bars = base(len);
  let r: VpciResult | null = null;
  try { r = run(bars); } catch (e) { ok(`no throw on ${len} bars (${String(e)})`, false); }
  ok(`${len} bars: result`, r != null);
  if (!r) continue;
  const lens = [
    ...Object.entries(r.series).map(([k, s]) => [k, s.length] as const),
    ['barColor', r.barColor.length] as const,
    ...Object.entries(r.perBar).map(([k, s]) => [`perBar.${k}`, s.length] as const),
  ];
  for (const [k, l] of lens) eq(`${len} bars: ${k} aligned`, l, len);
  eq(`${len} bars: cells`, r.cells.length, len === 0 ? 0 : 11);
}
// intraday, 1 bar, with no daily / m1 / m5: no throw
ok('1 intraday bar, no companions', vpci({ bars: [{ t: Date.parse('2026-12-01T09:30:00-05:00'), o: 1, h: 1, l: 1, c: 1, v: 1 }], chartTf: 5 }).cells.length === 11);

// ---- the plots VPCI draws: VWAP (internal) and the 3-bar coil barcolor ----------------------
// VPCI V12.3 has no oscillator line. Its session VWAP: reset at the new day (or the first
// pre-market bar), sum(hlc3 * volume) / sum(volume).
{
  const t = (hhmm: string) => Date.parse(`2026-12-01T${hhmm}:00-05:00`);
  const bars: Bar[] = [
    { t: t('09:30'), o: 10, h: 12, l: 9, c: 11, v: 100 },   // hlc3 32/3
    { t: t('09:35'), o: 11, h: 13, l: 11, c: 12, v: 300 },  // hlc3 12
    { t: t('09:40'), o: 12, h: 12, l: 9, c: 9, v: 200 },    // hlc3 10
  ];
  const r = vpci({ bars, chartTf: 5 });
  near('VWAP bar 1', r.series.vwap[0], 32 / 3);
  near('VWAP bar 2', r.series.vwap[1], (32 / 3 * 100 + 12 * 300) / 400);
  near('VWAP bar 3', r.series.vwap[2], (32 / 3 * 100 + 12 * 300 + 10 * 200) / 600);
}
// "A bar is colored when it and the 2 bars before it overlap and all 3 fit inside a tight range"
// (span <= 1.2 x ATR(14)); light green when the coil bar closed up, light red when down.
{
  const bs = base(30);
  const p = bs[29].c;
  bs.push(b(30, p, p + 0.4, p - 0.2, p + 0.1), b(31, p + 0.1, p + 0.35, p - 0.1, p + 0.2), b(32, p + 0.2, p + 0.3, p - 0.15, p - 0.05));
  const r = run(bs);
  eq('coil bar (closed down) coloured light red', r.barColor[32], '#EF5350');
  const bs2 = bs.slice(0, 32).concat([b(32, p + 0.2, p + 0.3, p - 0.15, p + 0.25)]);
  eq('coil bar (closed up) coloured light green', run(bs2).barColor[32], '#66BB6A');
  const bs3 = bs.slice(0, 32).concat([b(32, p + 0.2, p + 3, p + 0.15, p + 2.9)]);
  eq('a bar that leaves the coil is not coloured', run(bs3).barColor[32], null);
}

// ---- CNF ------------------------------------------------------------------------------------
// CNF = ±15 EMA stack + 15 macro when 50 > 200 EMA of completed days (0 when below: owner, 11 Dec 2026) + ±15 MACD + ±15 money flow
//     + ±15 VTR + ±10 VWAP (0 on daily) + ±10 stochastic dot in the last 5 bars + ±5 divergence.
// A steady 0.5%/day climb, every bar closing at its high, flat volume: 10>21>50 EMA (+15), macro
// 50 > 200 (+15), MACD hist > 0 and line > signal (+15), money flow 100 (+15), VTR >= 60 (+15),
// no dots (K pinned at 100, band width 0), no pivots so no divergence => 75.
{
  const bars: Bar[] = [];
  let p = 50;
  for (let k = 0; k < 260; k++) { const o = p; p *= 1.005; bars.push(b(k, o, p, o * 0.999, p)); }
  const r = run(bars);
  eq('CNF on a steady climb = 75', r.series.cnf[259], 75);
  eq('CNF cell text', r.cells.find(c => c.key === 'CNF')?.text, '75 ↑');
  eq('CNF cell bright green (50+)', r.cells.find(c => c.key === 'CNF')?.tone, 'brightUp');
  ok('CNF hover lists the macro term', /\+15 {2}Macro trend/.test(r.cells.find(c => c.key === 'CNF')?.tip ?? ''));
  eq('TRD full bull alignment ↑↑↑', r.cells.find(c => c.key === 'TRD')?.text, '↑↑↑');
  // the mirror: a steady decline closing at the lows => -60 (the macro term no longer takes 15 off when 50 < 200)
  const dn = bars.map(x => ({ ...x, o: 400 - x.o, c: 400 - x.c, h: 400 - x.l, l: 400 - x.h }));  // accelerating fall, closes at the lows
  eq('CNF on a steady decline = -60', run(dn).series.cnf[259], -60);
  ok('CNF hover says the down macro term costs nothing', /  0  Macro trend \(down: no penalty\)/.test(run(dn).cells.find(c => c.key === 'CNF')?.tip ?? ''));
  eq('TRD full bear alignment ↓↓↓', run(dn).cells.find(c => c.key === 'TRD')?.text, '↓↓↓');
}

// ---- GO and STP -----------------------------------------------------------------------------
// "GO / STP: a setup fired." A 6-bar dip then a strong up bar: the stochastic turns up from
// oversold (blue dot in the last 3 bars) and price crosses back over the 10 EMA on a strong bar
// = REV (stochastic turn). Basics are not 2 of 3 up, so it is a plain GO.
{
  const bs = dipThenUp(6, 1.5);
  const r = run(bs);
  const m = at(r, bs, 66);
  eq('GO fires on the turn bar', m.map(x => x.text).join(), 'GO');
  eq('GO engine', m[0]?.engine, 'REV');
  eq('GO marker sits below the bar', m[0]?.position, 'below');
  eq('GO tip names the setup', m[0]?.tip, 'GO — Reversal: stochastic turn');
  eq('MST cell shows GO', r.cells.find(c => c.key === 'MST')?.text, 'GO');
  eq('MST tone bright green (V11.4: every GO is full bright)', r.cells.find(c => c.key === 'MST')?.tone, 'brightUp');
  // the exact mirror fires STP
  const rm = run(mirror(bs));
  const mm = at(rm, bs, 66);
  eq('STP fires on the mirrored bar', mm.map(x => x.text).join(), 'STP');
  eq('STP marker above the bar', mm[0]?.position, 'above');
}
// V11.6: "a close back above the 21 EMA after 5+ closes below it (up bar, close in the top 40%)
// fires GO". With price action and the 10/21 EMAs up (2 of 3 basics on a daily chart) it is GO!.
{
  const bs = dipThenUp(8, 3.0);
  const r = run(bs);
  const m = at(r, bs, 68);
  eq('21 EMA reclaim fires', m[0]?.engine, 'E21');
  eq('… as GO! (basics 2 of 3)', m[0]?.text, 'GO!');
  ok('… hover says how many closes below', /after 8 closes below it/.test(m[0]?.tip ?? ''));
  eq('mirror: 21 EMA lost fires STP!', at(run(mirror(bs)), bs, 68).map(x => `${x.text}/${x.engine}`).join(), 'STP!/E21');
}

// ---- GO! from a power bar --------------------------------------------------------------------
// V6.7: "power bar (3x volume, 70% body, close in the end fifth) = GO!!/STP!!"; V9.0: "'!' = the
// basics agree with it (3 of 4), or it is a power bar"; V10.6: "GO!! needs CNF at 70 or higher".
{
  const bs = base(80);
  const p = bs[79].c;
  const power = bs.concat([b(80, p, p + 3.05, p - 0.05, p + 3, 6e6)]);
  const r = run(power);
  const m = at(r, power, 80);
  eq('power bar engine', m[0]?.engine, 'PWR');
  ok('power bar is at least GO!', (m[0]?.strength ?? 0) >= 1 && /^GO!/.test(m[0]?.text ?? ''));
  eq('CNF 70 on that bar, so GO!!', [r.series.cnf[80], m[0]?.text].join(), '70,GO!!');
  ok('hover gives the volume multiple', /Power bar: 6x the last 5 bars' volume, closed at the high/.test(m[0]?.tip ?? ''));
  // the same bar on ordinary volume is not a power bar
  const plain = bs.concat([b(80, p, p + 3.05, p - 0.05, p + 3, 1e6)]);
  ok('same bar on 1x volume: no PWR', at(run(plain), plain, 80).every(x => x.engine !== 'PWR'));
}

// ---- squeeze release ------------------------------------------------------------------------
// V9.3: "SQZ! = the squeeze is releasing, and MST says GO! / STP! on that bar" — RMV <= 20 for
// 3+ bars, then out of the squeeze with the close above the squeeze high (below the low for STP!).
{
  const bs = base(60); let p = bs[59].c;
  for (let k = 60; k < 70; k++) { bs.push(b(k, p, p + 0.05, p - 0.05, p + 0.01)); p += 0.01; }
  const up = bs.concat([b(70, p, p + 2, p - 0.02, p + 1.9, 1.2e6)]);
  const ru = run(up);
  const mu = at(ru, up, 70);
  eq('squeeze release up engine', mu[0]?.engine, 'SQB');
  ok('squeeze release up is GO! (or GO!! with CNF 70+)', (mu[0]?.strength ?? 0) >= 1 && /^GO!/.test(mu[0]?.text ?? ''));
  eq('VM reads SQZ! on the release bar', ru.perBar.vm[70].text, 'SQZ!');
  eq('VM SQZ! bright green', ru.perBar.vm[70].tone, 'brightUp');
  eq('VM reads a squeeze the bar before', ru.perBar.vm[69].text.slice(0, 3), 'CIL');
  ok('squeeze hover names the range and bar count', /Squeeze release: closed above the squeeze high [\d.]+ after \d+ bars/.test(mu[0]?.tip ?? ''));
  const dn = base(60); p = dn[59].c;
  for (let k = 60; k < 70; k++) { dn.push(b(k, p, p + 0.05, p - 0.05, p - 0.01)); p -= 0.01; }
  dn.push(b(70, p, p + 0.02, p - 2, p - 1.9, 1.2e6));
  const rd = run(dn);
  eq('squeeze release down = STP! (SQB)', at(rd, dn, 70).map(x => `${x.text}/${x.engine}`).join(), 'STP!/SQB');
  eq('VM SQZ! bright red', rd.perBar.vm[70].tone, 'brightDown');
}

// ---- spacing ----------------------------------------------------------------------------------
// V9.0: "after a GO, another GO waits this many bars (same for STP). A STP in between resets it,
// and a GO! may follow a plain GO right away. A key-level break ... is never held back" (+ V11.6
// 21 EMA reclaim / loss). Checked over every pair of consecutive same-side signals on a long
// random walk, then against sigGapBars = 0.
{
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const bars: Bar[] = []; let p = 100;
  for (let k = 0; k < 1500; k++) {
    const o = p; p *= 1 + (rnd() - 0.5) * 0.04;
    bars.push(b(k, o, Math.max(o, p) * (1 + rnd() * 0.01), Math.min(o, p) * (1 - rnd() * 0.01), p, 1e6 * (0.5 + rnd() * (rnd() < 0.05 ? 6 : 1.5))));
  }
  const r = run(bars);
  const idx = new Map(bars.map((x, i) => [x.t, i]));
  let bad = 0, checked = 0;
  for (let q = 1; q < r.markers.length; q++) {
    const a = r.markers[q - 1], m = r.markers[q];
    if (a.side !== m.side) continue;
    checked++;
    const gap = idx.get(m.t)! - idx.get(a.t)!;
    const exempt = m.engine === 'LBK' || m.engine === 'E21' || (m.strength > 0 && a.strength === 0);
    if (gap < 10 && !exempt) bad++;
  }
  ok(`random walk: ${r.markers.length} signals, ${checked} same-side pairs checked`, checked > 20);
  eq('no same-side signal inside 10 bars (unless exempt)', bad, 0);
  const r0 = run(bars, { sigGapBars: 0 });
  ok('sigGapBars 0 lets more signals through', r0.markers.length > r.markers.length);
  let close0 = 0;
  for (let q = 1; q < r0.markers.length; q++) {
    const a = r0.markers[q - 1], m = r0.markers[q];
    if (a.side === m.side && idx.get(m.t)! - idx.get(a.t)! < 10 && !(m.engine === 'LBK' || m.engine === 'E21' || (m.strength > 0 && a.strength === 0))) close0++;
  }
  ok('… and those include same-side signals under 10 bars apart', close0 > 0);
  // owner preferences: the MST cell only ever shows GO / GO! / GO!! / STP / STP! / 1-3 arrows / —
  const allowed = new Set(['GO', 'GO!', 'GO!!', 'STP', 'STP!', '↑', '↑↑', '↑↑↑', '↓', '↓↓', '↓↓↓', '—']);
  ok('MST vocabulary', r.perBar.mst.every(x => allowed.has(x.text)));
  ok('no STP!! (V10.8)', r.markers.every(x => x.text !== 'STP!!'));
  ok('MST tones are bright green / bright red / gray only', r.perBar.mst.every(x => ['brightUp', 'brightDown', 'neutral'].includes(x.tone)));
  ok('GO!! only with CNF 70+', r.markers.filter(x => x.text === 'GO!!').every(x => (r.series.cnf[idx.get(x.t)!] ?? 0) >= 70));
}

// ---- intraday smoke: 5-minute session with daily + companions --------------------------------
{
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const bars: Bar[] = []; let p = 100;
  for (const d of ['2026-11-30', '2026-12-01', '2026-12-02']) {
    const t0 = Date.parse(`${d}T04:00:00-05:00`);
    for (let m = 0; m < 192; m++) {
      const o = p; p *= 1 + (rnd() - 0.5) * 0.006;
      bars.push({ t: t0 + m * 300000, o, h: Math.max(o, p) * (1 + rnd() * 0.002), l: Math.min(o, p) * (1 - rnd() * 0.002), c: p, v: 1000 + rnd() * 4000 });
    }
  }
  const daily: Bar[] = [];
  let q = 95;
  for (let k = 0; k < 300; k++) { const o = q; q *= 1 + (rnd() - 0.48) * 0.02; daily.push({ t: Date.parse('2025-09-01T00:00:00-04:00') + k * 86400000, o, h: Math.max(o, q) * 1.01, l: Math.min(o, q) * 0.99, c: q, v: 2e6 }); }
  const dailyUpTo = daily.filter(x => x.t < Date.parse('2026-11-30T00:00:00-05:00'));
  const r = vpci({ bars, chartTf: 5, daily: dailyUpTo });
  eq('intraday: every series aligned', Object.values(r.series).every(s => s.length === bars.length), true);
  eq('intraday: cells in Pine order', r.cells.map(c => c.key).join(' '), 'RVOL VOL $VOL CNF TRD VM MST RHY CHG% VTR MF');
  ok('intraday: ORH / PDH levels present', r.levels.some(l => l.name === 'ORH') && r.levels.some(l => l.name === 'PDH'));
  ok('intraday: MST hover carries the basics read', /Basics: \d of 4/.test(r.cells.find(c => c.key === 'MST')?.tip ?? ''));
  ok('intraday: markers carry hover text', r.markers.every(m => m.tip.startsWith(m.text + ' — ')));
  // with 1-minute bars for today the OR is the 5-minute 9:30 range, not the first 5m bar's
  const m1: Bar[] = [];
  const t930 = Date.parse('2026-12-02T09:30:00-05:00');
  for (let k = 0; k < 10; k++) m1.push({ t: t930 + k * 60000, o: 100, h: 100 + (k < 5 ? k : 50), l: 99, c: 100, v: 100 });
  const r1 = vpci({ bars, chartTf: 5, daily: dailyUpTo, m1 });
  eq('m1: ORH from the first 5 one-minute bars', r1.levels.find(l => l.name === 'ORH')?.price, 104);
  // a forming last bar on a 5m chart still fires (V11.0: under 15 minutes signals fire live)
  ok('lastBarForming runs', vpci({ bars, chartTf: 5, daily: dailyUpTo, opts: { lastBarForming: true } }).cells.length === 11);
}

// ---- the owner's TradingView chart (NVDA, Day Trader profile), when the saved bars exist ----
// TradingView's own bars, saved as {sym, res, bars: [[timeSec, o, h, l, c, v], ...]}. Skipped when
// the folder is missing (CI). Targets are the cells TradingView VPCI V12.3 showed on the last bar.
{
  const dir = process.env.VPCI_TV_DIR ?? '/private/tmp/claude-501/-Users-thomas-Documents-CTT/60181d52-fe50-4dee-a6ac-110222f81d29/scratchpad/tvcmp';
  const files = ['nvda_5.json', 'nvda_1.json', 'nvda_D.json', 'qqq_5.json', 'qqq_D.json', 'vix_5.json', 'vix_D.json'];
  if (files.every(f => existsSync(`${dir}/${f}`))) {
    const load = (f: string): Bar[] => (JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).bars as number[][]).map(r => ({ t: r[0] * 1000, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] ?? 0 }));
    const m5 = load('nvda_5.json'), m1 = load('nvda_1.json'), daily = load('nvda_D.json');
    const qqq = { m5: load('qqq_5.json'), daily: load('qqq_D.json') }, vix = { m5: load('vix_5.json'), daily: load('vix_D.json') };
    const want = {
      5: 'RVOL 0.6x | VOL 282.86M | $VOL 42.99B | CNF 35 ↑ | TRD CHP | VM CIL↑★ | MST ↑ | RHY ↑ | CHG% 1% | VTR 50 | MF 78 ↓',
      D: 'RVOL 0.6x | VOL 282.86M | $VOL 43.15B | CNF 30 ↑ | TRD ↓↓ | VM DFT↓ | MST ↑ | RHY ↑ | CHG% 1.37% | VTR 68 | MF 84 ↑',
    } as const;
    for (const tf of [5, 'D'] as const) {
      const r = vpci({ bars: tf === 5 ? m5 : daily, chartTf: tf, daily, m1, m5, qqq, vix });
      eq(`TradingView NVDA ${tf} last-bar cells`, r.cells.map(c => `${c.key} ${c.text}`).join(' | '), want[tf]);
    }
    // the RS term is what takes VTR from 55 to 50: NVDA/QQQ daily RSI 40 or less = -5
    eq('without QQQ the RS term is 0', vpci({ bars: m5, chartTf: 5, daily, m1, m5 }).cells.find(c => c.key === 'VTR')?.text, '55');
  } else console.log('  (TradingView comparison bars not found — NVDA block skipped)');
}

// ---- dots past 20 / 80 only, the same as BDRD on the chart (owner, 26 Dec 2026) ----
{
  const bars: Bar[] = [];
  let seed = 11, p = 100;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 600; i++) { const c = p * (1 + (rnd() - 0.495) * 0.03); bars.push({ t: Date.parse('2024-01-02T14:30:00Z') + i * 86_400_000, o: p, h: Math.max(p, c) * 1.004, l: Math.min(p, c) * 0.996, c, v: 1e7 }); p = c; }
  const all = vpci({ bars, chartTf: 'D', opts: { dotExtreme: 100 } }).series, now = vpci({ bars, chartTf: 'D' }).series, bd = bdrdSignals(bars, 'D', { extreme: 20 });
  ok('fewer dots than every cross', now.blueDot.filter(Boolean).length < all.blueDot.filter(Boolean).length && now.blueDot.some(Boolean) && now.redDot.some(Boolean));
  eq('blue dots are the same as BDRD\'s', JSON.stringify(now.blueDot), JSON.stringify(bd.buy));
  eq('red dots are the same as BDRD\'s', JSON.stringify(now.redDot), JSON.stringify(bd.sell));
}

done('vpci');
