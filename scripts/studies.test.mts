/* scripts/studies.test.mts — the CTT chart's built-in study library (lib/chart/studies).
 *
 * Hand-checkable values for the textbook definitions, plus a sweep that every study computes on
 * 300 synthetic bars (and on empty/short input) without throwing and with full-length plots.
 *
 *   npx tsx scripts/studies.test.mts
 */

import { eq, near, ok, done } from './testkit.mts';
import { STUDIES, studyById, defaultInputs, savedInputs, maLines, source, type StudyDef } from '../src/lib/chart/studies.ts';
import type { Bar } from '../src/lib/chart/indicators.ts';

const bar = (t: number, o: number, h: number, l: number, c: number, v = 1000): Bar => ({ t, o, h, l, c, v });
const closes = (cs: number[], v = 1000): Bar[] => cs.map((c, i) => bar(i * 60000, c, c, c, c, v));
const run = (id: string, bars: Bar[], inp: Record<string, number | string | boolean> = {}) => {
  const def = studyById(id);
  if (!def) throw new Error(`no study ${id}`);
  return def.compute(bars, inp);
};

// ---- registry ----
const ids = STUDIES.map(s => s.id);
eq('ids are unique', new Set(ids).size, ids.length);
ok('ids are kebab-case', ids.every(id => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)));
for (const s of STUDIES) {
  const d = defaultInputs(s);
  ok(`${s.id}: defaultInputs matches every input default`, s.inputs.every(i => d[i.key] === i.default) && Object.keys(d).length === s.inputs.length);
  ok(`${s.id}: plot keys unique`, new Set(s.plots.map(p => p.key)).size === s.plots.length);
  ok(`${s.id}: fills name real plots`, (s.fills ?? []).every(f => s.plots.some(p => p.key === f.a) && s.plots.some(p => p.key === f.b)));
}
eq('studyById miss', studyById('nope'), undefined);

// ---- source ----
const sb = [bar(0, 1, 4, 0, 2)];
near('hl2', source(sb, 'hl2')[0], 2);
near('hlc3', source(sb, 'hlc3')[0], 2);
near('ohlc4', source(sb, 'ohlc4')[0], 1.75);

// ---- moving averages ----
const s1 = run('sma', closes([1, 2, 3, 4]), { len: 3 }).series.ma;
eq('SMA warm-up null', s1[1], null);
near('SMA(3) of 2,3,4 = 3', s1[3], 3);
const e1 = run('ema', closes([1, 2, 3, 4, 5]), { len: 3 }).series.ma;
eq('EMA warm-up null', e1[1], null);
near('EMA(3) seed = SMA(1,2,3) = 2', e1[2], 2);
near('EMA(3) next = 0.5*4 + 0.5*2 = 3', e1[3], 3);
near('EMA(3) next = 0.5*5 + 0.5*3 = 4', e1[4], 4);
// four lines in one SMA / EMA; one saved before that keeps its single line
{
  const up = closes(Array.from({ length: 60 }, (_, i) => i + 1)), def = studyById('ema')!;
  const four = def.compute(up, { len: 3, len2: 5, len3: 8, len4: 10 }).series;
  near('line 2 is its own EMA', four.ma2[59], run('ema', up, { len: 5 }).series.ma[59]!);
  near('line 4 is its own EMA', four.ma4[59], run('ema', up, { len: 10 }).series.ma[59]!);
  ok('a line switched off draws nothing', def.compute(up, { on3: false }).series.ma3.every(v => v == null));
  const old = savedInputs(def, { len: 20, src: 'close' });
  eq('an old EMA 20 stays one line', JSON.stringify(maLines(def, old)), '[[0,20]]');
  eq('a new one has four', maLines(def, defaultInputs(def))!.length, 4);
  eq('other studies are not multi-line', maLines(studyById('rsi')!, {}), null);
}
near('WMA(3) of 1,2,3 = (1+4+9)/6', run('wma', closes([1, 2, 3]), { len: 3 }).series.ma[2], 14 / 6);
// HMA on a straight line: WMA(n) of a line lags by (n-1)/3. len 16 -> WMA(8) lags 7/3, WMA(16) lags 5,
// so 2a-b leads by 1/3; the final WMA(4) lags 1 -> net lag 2/3: 139 - 2/3.
const line = closes(Array.from({ length: 40 }, (_, i) => 100 + i));
near('HMA lag on a straight line', run('hma', line, { len: 16 }).series.ma[39], 139 - 2 / 3, 1e-9);

// ---- RSI (Wilder) ----
// 15 closes -> 14 changes: 10 gains of +1, 4 losses of -1.
//   avg gain = 10/14, avg loss = 4/14, RS = 2.5, RSI = 100 - 100/3.5 = 71.428571
// one more close +2: avg gain = (10/14*13 + 2)/14 = 158/196, avg loss = (4/14*13)/14 = 52/196
//   RS = 158/52 = 79/26, RSI = 100 - 100*26/105 = 75.238095
const rc = [100, 101, 102, 101, 102, 103, 102, 103, 104, 103, 104, 105, 104, 105, 106];
const r1 = run('rsi', closes(rc)).series.rsi;
eq('RSI warm-up null at 13', r1[13], null);
near('RSI(14) first value', r1[14], 100 - 100 / 3.5, 1e-9);
near('RSI(14) Wilder step', run('rsi', closes([...rc, 108])).series.rsi[15], 100 - (100 * 26) / 105, 1e-9);
near('RSI all gains = 100', run('rsi', line).series.rsi[39], 100);

// ---- synthetic bars (seeded random walk, 5-minute bars) ----
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const t0 = Date.parse('2026-12-01T09:30:00-05:00');
const syn: Bar[] = [];
let px = 100;
for (let i = 0; i < 300; i++) {
  const o = px, c = Math.max(1, o + (rnd() - 0.5) * 2);
  const h = Math.max(o, c) + rnd(), l = Math.min(o, c) - rnd();
  syn.push(bar(t0 + i * 300000, o, h, l, c, Math.round(1000 + rnd() * 9000)));
  px = c;
}

// ---- MACD ----
const m = run('macd', syn);
const histOk = m.series.hist.every((h, i) => {
  const a = m.series.macd[i], b = m.series.signal[i];
  return a == null || b == null ? h == null : h != null && Math.abs(h - (a - b)) < 1e-9;
});
ok('MACD histogram = macd - signal', histOk);
eq('MACD warm-up: macd null at 24', m.series.macd[24], null);
ok('MACD ready at 25', m.series.macd[25] != null);
eq('MACD signal null at 32', m.series.signal[32], null);
ok('MACD signal ready at 33', m.series.signal[33] != null);
ok('MACD colours set wherever hist is', m.colors!.hist.every((c, i) => (m.series.hist[i] == null) === (c == null)));
ok('MACD uses 4 colours', new Set(m.colors!.hist.filter(Boolean)).size === 4);

// ---- Bollinger (population stdev) ----
// 2,4,4,4,5,5,7,9: mean 5, population stdev 2 -> upper 9, lower 1
const bb = run('bb', closes([2, 4, 4, 4, 5, 5, 7, 9]), { len: 8, mult: 2 }).series;
near('BB upper = 5 + 2 * stdev', bb.upper[7], 9);
ok('BB has no middle line (owner, 3 Dec 2026)', !('basis' in bb));
near('BB lower', bb.lower[7], 1);
eq('BB warm-up', bb.upper[6], null);

// ---- VWAP resets at a new ET session ----
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00-05:00`);
const vb: Bar[] = [
  bar(at('2026-12-01', '09:30'), 10, 10, 10, 10, 100),
  bar(at('2026-12-01', '09:35'), 20, 20, 20, 20, 300),   // (1000 + 6000) / 400 = 17.5
  bar(at('2026-12-02', '09:30'), 50, 50, 50, 50, 10),    // new session: vwap = its own price
];
const vw = run('vwap', vb, { bands: true }).series;
near('VWAP day 1 bar 1', vw.vwap[0], 10);
near('VWAP day 1 bar 2', vw.vwap[1], 17.5);
near('VWAP resets on day 2', vw.vwap[2], 50);
// volume-weighted variance: (100*100 + 300*400)/400 - 17.5^2 = 325 - 306.25 = 18.75
near('VWAP band 1 = vwap + 1 sd', vw.up1[1], 17.5 + Math.sqrt(18.75));
near('VWAP band 2 = vwap - 2 sd', vw.lo2[1], 17.5 - 2 * Math.sqrt(18.75));
near('VWAP band collapses on a fresh one-price session', vw.up1[2], 50);
const vwOff = run('vwap', vb).series;   // off by default (owner, 15 Dec 2026)
ok('VWAP bands off -> band series null', vwOff.up1.every(v => v == null) && vwOff.vwap[1] != null);
eq('VWAP zero volume -> null', run('vwap', [bar(at('2026-12-01', '09:30'), 1, 1, 1, 1, 0)]).series.vwap[0], null);

// ---- two VWAPs: the regular one from 9:30, the pre-market one from 4:00 all day (owner, 2 Jan 2027) ----
const pb: Bar[] = [
  bar(at('2026-12-01', '04:00'), 10, 10, 10, 10, 100),
  bar(at('2026-12-01', '09:25'), 20, 20, 20, 20, 100),
  bar(at('2026-12-01', '09:30'), 30, 30, 30, 30, 200),
  bar(at('2026-12-01', '09:35'), 40, 40, 40, 40, 400),
  bar(at('2026-12-02', '04:00'), 50, 50, 50, 50, 10),
];
const pv = run('vwap', pb).series;
eq('regular VWAP is empty before 9:30', pv.vwap[1], null);
near('regular VWAP starts fresh at 9:30', pv.vwap[2], 30);
near('regular VWAP leaves out the pre-market', pv.vwap[3], 22000 / 600);
near('pre-market VWAP builds from 4:00', pv.pm[1], 15);
near('pre-market VWAP carries through the open', pv.pm[2], 22.5);
near('pre-market VWAP runs on into the day', pv.pm[3], 25000 / 800);
near('pre-market VWAP resets next morning', pv.pm[4], 50);
eq('regular VWAP is empty next pre-market', pv.vwap[4], null);
ok('pre-market VWAP can be switched off', run('vwap', pb, { pm: false }).series.pm.every(v => v == null));
const cb = [bar(at('2026-12-01', '01:00'), 10, 10, 10, 10, 100), bar(at('2026-12-01', '05:00'), 20, 20, 20, 20, 100)];   // crypto: round the clock
near('crypto VWAP still runs from midnight', run('vwap', cb).series.vwap[1], 15);
ok('crypto has no pre-market VWAP', run('vwap', cb).series.pm.every(v => v == null));
const db = ['2026-12-01', '2026-12-02'].map(d => bar(at(d, '00:00'), 10, 10, 10, 10, 100));
ok('daily bars keep VWAP, no pre-market one', run('vwap', db).series.vwap.every(v => v === 10) && run('vwap', db).series.pm.every(v => v == null));

// ---- Supertrend flips on a strong reversal ----
const rev: Bar[] = [];
for (let i = 0; i < 40; i++) { const c = 100 + i; rev.push(bar(i * 60000, c - 0.5, c + 0.5, c - 1, c)); }
for (let i = 0; i < 20; i++) { const c = 135 - i * 4; rev.push(bar((40 + i) * 60000, c + 2, c + 2.5, c - 0.5, c)); }
const st = run('supertrend', rev);
const up = st.colors!.st[39], dn = st.colors!.st[59];
ok('Supertrend has a colour in the uptrend', up != null);
ok('Supertrend colour changes after the reversal', dn != null && dn !== up);
ok('Supertrend line below price in the uptrend', (st.series.st[39] as number) < rev[39].c);
ok('Supertrend line above price after the reversal', (st.series.st[59] as number) > rev[59].c);
const flip = st.colors!.st.findIndex((c, i) => i > 39 && c === dn);
eq('Supertrend null on the flip bar', st.series.st[flip], null);
eq('Supertrend warm-up null', st.series.st[8], null);

// ---- Parabolic SAR follows the trend ----
const sar = run('psar', rev).series.sar;
eq('SAR null on bar 0', sar[0], null);
ok('SAR below price in the uptrend', (sar[39] as number) < rev[39].l);
ok('SAR above price after the reversal', (sar[59] as number) > rev[59].h);

// ---- Stochastic / Williams %R / CCI / ROC on a straight line ----
const stc = run('stoch', line).series;
near('Stoch %K at the top of the range = 100', stc.k[39], 100);
near('Williams %R at the top = 0', run('willr', line).series.r[39], 0);
near('ROC(9) = 100*(139-130)/130', run('roc', line).series.roc[39], (100 * 9) / 130);
// CCI: last 20 of a line 0..19 step 1: mean dev = 5, src - mean = 9.5 -> 9.5 / (0.015 * 5)
near('CCI on a line', run('cci', closes(Array.from({ length: 20 }, (_, i) => i)), { src: 'close' }).series.cci[19], 9.5 / 0.075);

// ---- ATR / ADX ----
const at1 = run('atr', closes([1, 2, 3, 4]), { len: 3 }).series.atr;
near('ATR seed = mean TR (0,1,1)', at1[2], 2 / 3);
const dmi = run('dmi', line.map(b => ({ ...b, h: b.c + 1, l: b.c - 1 }))).series;
ok('DMI: +DI > -DI in a steady uptrend', (dmi.plus[39] as number) > (dmi.minus[39] as number));
near('ADX = 100 in a one-way trend', dmi.adx[39], 100);

// ---- OBV / MFI ----
const obv = run('obv', closes([1, 2, 1, 1, 3], 10)).series.obv;
eq('OBV cumulative', obv.join(','), '0,10,0,0,10');
near('MFI all up = 100', run('mfi', line).series.mfi[39], 100);

// ---- Volume Profile ----
const vpBars: Bar[] = [];
for (let i = 0; i < 20; i++) vpBars.push(bar(i, 10, 11, 10, 10.5, 100));        // light, low
vpBars.push(bar(20, 50, 51, 50, 50.5, 10000));                                    // heavy, at 50-51
for (let i = 0; i < 10; i++) vpBars.push(bar(21 + i, 30, 40, 20, 25, 50));       // wide, light, down bars
const vp = run('vp', vpBars);
const total = vpBars.reduce((s, b) => s + b.v, 0);
eq('VP rows = bins', vp.profile!.length, 24);
near('VP total volume = sum of bar volume', vp.profile!.reduce((s, r) => s + r.vol, 0), total, 1e-6);
near('VP up volume = sum of up-bar volume', vp.profile!.reduce((s, r) => s + r.upVol, 0), 20 * 100 + 10000, 1e-6);
ok('VP POC in the heavy-volume area', vp.poc != null && vp.poc >= 49 && vp.poc <= 51);
near('VP spans min low to max high', vp.profile![0].lo, 10);
near('VP top', vp.profile![23].hi, 51);
eq('VP empty -> no rows', run('vp', []).profile!.length, 0);
const flat = run('vp', [bar(0, 5, 5, 5, 5, 7), bar(1, 5, 5, 5, 5, 3)]);
near('VP flat prices -> one row holding all volume', flat.profile!.reduce((s, r) => s + r.vol, 0), 10);

// ---- every study: 300 bars, empty and short input ----
const finiteOrNull = (a: (number | null)[]) => a.every(v => v == null || Number.isFinite(v));
const sweep = (s: StudyDef, bars: Bar[], label: string) => {
  let out;
  try { out = s.compute(bars, defaultInputs(s)); } catch (err) { ok(`${s.id} ${label}: threw ${(err as Error).message}`, false); return; }
  ok(`${s.id} ${label}: every plot key present and length ${bars.length}`, s.plots.every(p => out.series[p.key]?.length === bars.length));
  ok(`${s.id} ${label}: values finite or null`, s.plots.every(p => finiteOrNull(out.series[p.key])));
  return out;
};
for (const s of STUDIES) {
  const out = sweep(s, syn, '300 bars');
  const full = s.id === 'vwap' ? s.compute(syn, { ...defaultInputs(s), bands: true }) : out;   // its bands are off by default
  // (the pre-market VWAP is empty on these round-the-clock bars; it has its own checks above)
  if (full) ok(`${s.id}: every plot has values on 300 bars`, s.plots.every(p => (s.id === 'vwap' && p.key === 'pm') || full.series[p.key].some(v => v != null)));
  for (const n of [0, 1, 2, 5]) sweep(s, syn.slice(0, n), `${n} bars`);
  // partial inputs fall back to defaults
  try { s.compute(syn, {}); ok(`${s.id}: empty inputs ok`, true); } catch { ok(`${s.id}: empty inputs threw`, false); }
}

done('studies');
