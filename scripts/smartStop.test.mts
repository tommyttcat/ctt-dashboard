// scripts/smartStop.test.mts — where a smart stop goes, and how many shares (lib/chart/smartStop).
import assert from 'node:assert/strict';
import { STUDIES } from '../src/lib/chart/studies';
import { dodgeRound, offRound, recentEdge, sharesFor, smartStop, tightRange, todayVwap, type StopLevel } from '../src/lib/chart/smartStop';

const L = (p: number, name: string, w = 1): StopLevel => ({ p, name, w });
const base = { last: 100, atrD: 4, atrC: 0.3, kind: 'intraday' as const };
const get = (side: 'long' | 'short', levels: StopLevel[], more = {}) => smartStop({ ...base, side, levels, ...more });

// 0.20 of the daily ATR past the level (0.8 here), then off the round price: 98 - 0.8 = 97.20 -> 97.19.
let r = get('long', [L(98, 'swing low', 1.5)]);
assert.ok(r.ok && r.stop === 97.18 && r.names[0] === 'swing low' && r.past === 0.2, JSON.stringify(r));
// Early in the day: 0.25 past.
r = get('long', [L(98, 'swing low', 1.5)], { early: true });
assert.ok(r.ok && r.stop === 96.98 && r.past === 0.25);
// The nearest zone that fits; one further than a day's range gives no stop rather than a guess.
r = get('long', [L(99.7, 'swing low'), L(97, 'opening range low', 2)]);
assert.ok(r.ok && r.names[0] === 'swing low' && r.stop === 98.88);
r = get('long', [L(96.5, '50-day', 2)]);
assert.ok(!r.ok && /no level/.test(r.why));
assert.ok(!get('long', []).ok); assert.ok(!get('long', [L(98, 'VWAP')], { atrD: null }).ok); assert.ok(!get('long', [L(98, 'VWAP')], { last: 0 }).ok);
// Levels close together are one zone; the stop goes past its far edge.
r = get('long', [L(98, 'swing low', 1.5), L(97.7, 'opening range low', 2)]);
assert.ok(r.ok && r.names.length === 2 && r.stop === 96.88);
// A ladder of levels never merges into one tall zone.
r = get('long', [98.9, 98.6, 98.3, 98, 97.7, 97.4].map((p, i) => L(p, `l${i}`, 1)));
assert.ok(r.ok && r.zone[1] - r.zone[0] <= 1.0001);
// Shorts mirror, and levels on the wrong side never count.
r = get('short', [L(102, 'swing high', 1.5), L(98, 'opening range low', 5)]);
assert.ok(r.ok && r.stop === 102.82 && r.names[0] === 'swing high');
// VWAP first, 0.05 ATR (0.2 here) past it, over nearer levels and zone-mates, both sides; too close or too far → the zones.
r = get('long', [L(99, 'opening range low', 2), L(98.5, 'VWAP', 1.5), L(98.2, 'yesterday’s low', 2)], { early: true });
assert.ok(r.ok && r.stop === 98.28 && r.names.join() === 'VWAP' && r.past === 0.05, JSON.stringify(r));
r = get('short', [L(101.5, 'VWAP', 1.5), L(101, 'opening range high', 2)]);
assert.ok(r.ok && r.stop === 101.72 && r.names.join() === 'VWAP');
r = get('long', [L(99.9, 'VWAP', 1.5), L(98, 'opening range low', 2)]);
assert.ok(r.ok && r.names[0] !== 'VWAP' || r.ok && r.stop < 99.4);
r = get('long', [L(95, 'VWAP', 1.5), L(98, 'opening range low', 2)]);
assert.ok(r.ok && r.names[0] === 'opening range low');
assert.ok(get('long', [L(96.5, '21-day'), L(98.5, 'VWAP')], { kind: 'D' }).ok);
assert.ok(!get('long', [L(102, 'VWAP')]).ok);
// A choppy chart: 1.5 of its bars is the floor; wider than a day's range is refused.
r = get('long', [L(99.5, 'a'), L(97.5, 'b')], { atrC: 1.2 });
assert.ok(r.ok && r.names[0] === 'b');
assert.ok(!get('long', [L(97, 'b')], { atrC: 3 }).ok);
// Daily charts use a wider band.
assert.ok(!get('long', [L(99, '10-day')], { kind: 'D' }).ok); assert.ok(get('long', [L(95, '21-day')], { kind: 'D' }).ok);
// Under a dollar: whole cents, above zero.
r = smartStop({ side: 'long', last: 0.5, atrD: 0.05, atrC: 0.005, kind: 'intraday', levels: [L(0.48, 'VWAP')] });
assert.ok(r.ok && r.stop > 0.46 && r.stop < 0.48);

// Never a round price, and always moved away from the market.
for (let c = 2000; c < 2200; c++) {
  const s = Math.round(dodgeRound(c / 100, 'long') * 100), b = Math.round(dodgeRound(c / 100, 'short') * 100);
  assert.ok(s % 5 === 3 && s <= c && c - s < 5, `${c} ${s}`); assert.ok(b % 5 === 2 && b >= c && b - c < 5, `${c} ${b}`);
}
assert.equal(dodgeRound(50, 'long'), 49.98); assert.equal(dodgeRound(50, 'short'), 50.02); assert.equal(dodgeRound(20.1, 'long'), 20.08);
assert.equal(dodgeRound(3.5, 'long'), 3.48); assert.equal(dodgeRound(3.49, 'long'), 3.48); assert.equal(dodgeRound(3.47, 'long'), 3.47); assert.equal(dodgeRound(0.5, 'long'), 0.48);

assert.deepEqual(sharesFor(100, 2.16, 100, null), { qty: 46, capped: false });
assert.deepEqual(sharesFor(100, 0.5, 100, 5000), { qty: 50, capped: true });
assert.deepEqual(sharesFor(0, 1, 100, null), { qty: 0, capped: false }); assert.equal(sharesFor(100, 0, 100, null).qty, 0);

const t = Date.parse('2026-12-02T15:00:00Z'), bar = (i: number, p: number, v: number, day = 0) => ({ t: t + i * 300_000 - day * 86_400_000, o: p, h: p, l: p, c: p, v });
assert.equal(todayVwap([bar(0, 50, 1e6, 1), bar(0, 100, 100), bar(1, 110, 300)]), 107.5, 'today only');
// The chart's two VWAPs (2 Jan 2027): the pre-market one before 9:30, the one that starts fresh at 9:30 after it.
{
  const at = (hm: string, p: number, v: number) => ({ t: Date.parse(`2026-12-01T${hm}:00-05:00`), o: p, h: p, l: p, c: p, v });
  const pm = [at('04:00', 10, 100), at('09:25', 20, 100)], rth = [at('09:30', 30, 100), at('09:35', 40, 300)];
  assert.equal(todayVwap(pm), 15, 'before the open: from 4:00');
  assert.equal(todayVwap([...pm, ...rth]), 37.5, 'after the open: from 9:30 only');
  assert.equal(todayVwap([at('01:00', 10, 100), ...rth]), (1000 + 3000 + 12000) / 500, 'crypto: the whole day');
  const study = STUDIES.find(x => x.id === 'vwap')!.compute([...pm, ...rth], {}).series;
  assert.equal(todayVwap([...pm, ...rth]), study.vwap[3], 'same number as the white line');
  assert.equal(todayVwap(pm), study.pm[1], 'same number as the orange line');
}
// The owner's two SOXL 3-minute charts, 3 Dec 2026 (Webull, [open, high, low, close]): where they put the stop themselves.
const t0 = Date.parse('2026-12-03T14:30:00Z');
const C = (rows: number[][]) => rows.map(([o, h, l, c], i) => ({ t: t0 + i * 180_000, o, h, l, c, v: 1 }));
const all = [
  [42.85, 43.46, 42.69, 43.33], [43.34, 44.09, 43.28, 43.88], [43.88, 44.41, 43.63, 43.65], [43.65, 44.72, 43.62, 44.46], [44.46, 44.66, 43.93, 44.26], [44.25, 44.27, 43.5, 43.8],
  [43.79, 44.4, 43.59, 44.22], [44.23, 44.53, 43.95, 43.95], [43.96, 44.89, 43.95, 44.75], [44.76, 45.14, 44.43, 44.47], [44.48, 44.9, 44.44, 44.74], [44.74, 44.88, 44.4, 44.75], [44.71, 44.86, 44.5, 44.8],
  [44.77, 44.81, 44.26, 44.29], [44.28, 44.75, 44.28, 44.38], [44.37, 45.05, 44.34, 44.93], [44.9, 45.85, 44.89, 45.34], [45.32, 45.49, 44.88, 45.26], [45.26, 45.33, 44.86, 45.23], [45.23, 45.62, 45.22, 45.54], [45.54, 45.99, 45.45, 45.71]];
const at = (n: number, last: number, side: 'long' | 'short' = 'long') => smartStop({ side, last, atrD: 3, atrC: 0.7, kind: 'intraday', levels: [L(43.6, 'VWAP', 1.5), L(42.69, 'opening range low', 2)], range: tightRange(C(all.slice(0, n)), 0.7, side, last) });
r = at(13, 44.6);   // 10:06, still inside it: the wick low 44.40 is close to the bodies, so it is the edge
assert.ok(r.ok && r.stop === 44.33 && /3-candle range/.test(r.names[0]), JSON.stringify(r));
r = at(21, 45.71);   // 10:30, broken out upward: under the bodies (45.23), long wicks to 44.86 ignored
assert.ok(r.ok && r.stop === 45.18 && /3-candle range/.test(r.names[0]), JSON.stringify(r));
// Back below the newer range: it no longer counts; the last two candles (low 44.86) are past the older one.
r = at(21, 45.1);
assert.ok(r.ok && r.stop === 44.83 && r.names[0] === 'the last 2 candles', JSON.stringify(r));
r = at(21, 45.1, 'short');   // a short: above the same bodies
assert.ok(r.ok && r.stop > 45.5 && Math.round(r.stop * 100) % 5 === 2, JSON.stringify(r));
assert.equal(tightRange(C(all.slice(0, 9)), 0.3, 'long', 44.7), null, 'a trending chart has none → VWAP');
// After the range: two finished candles past it → under those two; only one past it, or a pull-back under it → still the range.
const run = [...all, [45.71, 46.2, 45.6, 46.15], [46.15, 46.5, 46.05, 46.4]];
r = smartStop({ side: 'long', last: 46.4, atrD: 3, atrC: 0.7, kind: 'intraday', levels: [], range: tightRange(C(run), 0.7, 'long', 46.4) });
assert.ok(r.ok && r.names[0] === 'the last 2 candles' && r.stop === 45.38, JSON.stringify(r));   // the two lows 45.45 and 45.60
assert.equal(tightRange(C(run.slice(0, 22)), 0.7, 'long', 46.1)!.two, null, 'one candle past it');
const back = tightRange(C([...run.slice(0, 22), [46.15, 46.2, 45.1, 45.4], [45.4, 45.6, 45.3, 45.5]]), 0.7, 'long', 45.5);
assert.ok(back && back.two == null, 'a pull-back under the range keeps the range');
r = at(9, 44.7);
assert.ok(r.ok, JSON.stringify(r));
assert.equal(tightRange(C(all.slice(0, 3)), 0.7, 'long', 44), null); assert.equal(tightRange(C(all), null, 'long', 45), null);
// LAES 3-minute, 3 Dec 2026 11:48 ET: a fast stock with no tight range and no level in reach → under the last 3 candles.
const laes = C([[3.7, 3.82, 3.69, 3.74], [3.74, 3.74, 3.47, 3.48], [3.48, 3.62, 3.48, 3.58], [3.57, 3.69, 3.54, 3.69], [3.68, 3.7, 3.61, 3.65], [3.65, 3.67, 3.52, 3.55], [3.55, 3.55, 3.46, 3.49], [3.49, 3.64, 3.45, 3.62], [3.62, 3.78, 3.61, 3.68], [3.69, 3.86, 3.67, 3.74], [3.74, 3.84, 3.71, 3.8], [3.8, 3.88, 3.78, 3.83], [3.83, 3.89, 3.82, 3.85], [3.85, 3.86, 3.71, 3.77], [3.76, 3.88, 3.75, 3.88], [3.88, 3.93, 3.86, 3.87], [3.88, 3.9, 3.87, 3.89]]);
const fast = { atrD: 0.3, atrC: 0.13, kind: 'intraday' as const, levels: [] };
assert.equal(tightRange(laes, 0.13, 'long', 3.89), null);
assert.deepEqual(recentEdge(laes, 0.13, 'long', 3.89), { edge: 3.71, n: 3 });
r = smartStop({ side: 'long', last: 3.89, ...fast, range: null, recent: recentEdge(laes, 0.13, 'long', 3.89) });
assert.ok(r.ok && r.stop < 3.71 && r.stop > 3.66, JSON.stringify(r));
r = smartStop({ side: 'long', last: 3.89, ...fast, atrD: 0.1, range: null, recent: recentEdge(laes, 0.13, 'long', 3.89) });
assert.ok(r.ok, 'a stock far past its usual day still gets one');
r = smartStop({ side: 'short', last: 3.6, ...fast, range: null, recent: recentEdge(laes, 0.13, 'short', 3.6) });
assert.ok(r.ok && r.stop > 3.93, JSON.stringify(r));
// VWAP too far down → the last candles, not "all the way down".
r = smartStop({ side: 'long', last: 45.16, atrD: 3, atrC: 0.7, kind: 'intraday', levels: [L(43.3, 'VWAP', 1.5)], range: null, recent: { edge: 44.8, n: 3 } });
assert.ok(r.ok && r.stop === 44.73, JSON.stringify(r));
r = smartStop({ side: 'long', last: 43.37, atrD: 3, atrC: 0.7, kind: 'intraday', levels: [L(42.2, 'VWAP', 1.5)], range: null, recent: { edge: 42.69, n: 3 } });
assert.ok(r.ok && r.names[0] === 'VWAP', 'the owner’s 10:00 SOXL: VWAP, over a nearer low');
// A stop moved or placed by hand (3 Dec 2026, SNXX 2.50): only a nickel or dime is moved, two cents past it.
assert.equal(offRound(2.5, 'long'), 2.48); assert.equal(offRound(2.5, 'short'), 2.52); assert.equal(offRound(44.65, 'long'), 44.63); assert.equal(offRound(45, 'long'), 44.98);
assert.equal(offRound(44.61, 'long'), 44.61); assert.equal(offRound(2.49, 'long'), 2.49);
// Never a round price, under a dollar too.
for (let c = 5; c < 500; c++) for (const side of ['long', 'short'] as const) { const v = Math.round(dodgeRound(c / 100, side) * 100); assert.ok(v % 5 !== 0, `${side} ${c} ${v}`); }
console.log('smart stop: ok');

// ---- 14 Dec 2026: ORH / PDH etc. in the logic ----
{
  const { collectLevels, pastKey, smartStop: ss } = await import('../src/lib/chart/smartStop.ts');
  const day = Date.UTC(2026, 11, 14, 15, 0) / 1000;
  const view = Array.from({ length: 30 }, (_, i) => ({ t: day + i * 60, o: 36, h: 36.1, l: 35.9, c: 36, v: 1000 }));
  const today = { orh: 35.8, orl: 35.2, pmh: 35.6, pml: 35.0, pdh: 35.7, pdl: 34.5, pdc: 35.3, rthOpen: 35.4, atr: 1 } as never;
  const longLv = collectLevels('long', { view, daily: [], intraday: true, today, bdrd: [] }).map(l => l.name);
  for (const n of ['ORH', 'ORL', 'PDH', 'PDL', 'PMH', 'PML']) assert.ok(longLv.includes(n), `long sees ${n}`);
  // A candle stop at 35.85 with ORH 35.80 and PDH 35.72 just under it (ATR 1, near = 0.10): goes past both.
  const below = [{ p: 35.8, name: 'ORH', w: 2 }, { p: 35.72, name: 'PDH', w: 2 }, { p: 35.2, name: 'ORL', w: 2 }];
  const k = pastKey(35.85, 'long', below, 1);
  assert.equal(k.edge, 35.72); assert.deepEqual(k.names, ['ORH', 'PDH']);
  // Nothing near: unchanged.
  assert.deepEqual(pastKey(36.2, 'long', below, 1), { edge: 36.2, names: [] });
  // Short, mirrored: PDL 40.25 just over a 40.2 candle stop.
  assert.deepEqual(pastKey(40.2, 'short', [{ p: 40.25, name: 'PDL', w: 2 }], 1), { edge: 40.25, names: ['PDL'] });
  // Through smartStop: last 4 candles' low 35.85 → stop past PDH 35.72, named.
  const r = ss({ side: 'long', last: 36.3, atrD: 1, atrC: 0.1, kind: 'intraday', levels: below, recent: { edge: 35.85, n: 4 } });
  assert.ok(r.ok && r.stop < 35.72 && r.names.includes('PDH'), JSON.stringify(r));
  console.log('smart stop key levels: ok', r.ok && r.stop, r.ok && r.names.join(' + '));
}

// ---- 22 Dec 2026: the first stop is at most FIRST_MAX candles away ("initial stop is too wide") ----
{
  const { planSmartStop, capFirst, FIRST_MAX } = await import('../src/lib/chart/smartStop.ts');
  const mk = (side: 'long' | 'short', last: number, stop: number) => ({ ok: true as const, side, stop, names: ['halfway into the opening range'], zone: [stop, stop] as [number, number], dist: Math.abs(last - stop), pct: (Math.abs(last - stop) / last) * 100, atrs: 0.3, past: 0 });
  const plan = (side: 'long' | 'short', last: number, stop: number, atrC: number | null, had: number | null = null, steps: { n: number; stop: number }[] = []) =>
    planSmartStop({ smart: { long: mk('long', last, stop), short: mk('short', last, stop), steps: { long: steps, short: steps }, atrC, typed: () => ({ ...mk(side, last, stop), kind: 'break' }) }, side, last, avg: last, had });
  let p = plan('long', 44, 42.5, 0.4);
  assert.ok(p.ok && p.r.stop === 43.48 && p.kind === 'break' && /1\.25 candles/.test(p.where), JSON.stringify(p));   // 44 − 0.50, off the round price
  p = plan('short', 44, 45.5, 0.4);
  assert.ok(p.ok && p.r.stop === 44.52, JSON.stringify(p));
  p = plan('long', 44, 43.73, 0.4); assert.ok(p.ok && p.r.stop === 43.73 && /halfway/.test(p.r.names[0]), 'a nearer level is kept');
  p = plan('long', 44, 42.5, null); assert.ok(p.ok && p.r.stop === 42.5, 'daily and weekly charts are not capped');
  p = plan('long', 44, 42.5, 0.4, 42.6, [{ n: 2, stop: 42.93 }]); assert.ok(p.ok && p.r.stop === 42.93, 'a working stop still walks by candles');
  // Never wider than before, never on the wrong side, never on a nickel or dime, any price.
  for (let i = 0; i < 4000; i++) {
    const side = i % 2 ? 'long' as const : 'short' as const, sg = side === 'long' ? 1 : -1, last = Math.round((0.6 + (i % 400) * 0.37) * 100) / 100;
    const wide = Math.round((last - sg * last * (0.005 + (i % 17) / 300)) * 100) / 100, atrC = last * (0.001 + (i % 13) / 500), was = mk(side, last, wide);
    if (sg * (last - wide) <= 0) continue;
    const c = capFirst(was, last, atrC);
    assert.ok(sg * (last - c.stop) > 0 && sg * (c.stop - wide) >= -1e-9, `${side} ${last} ${wide} ${c.stop}`);
    if (c.stop !== wide) assert.ok(Math.round(c.stop * 100) % 5 !== 0 && sg * (last - c.stop) <= FIRST_MAX * atrC + 0.05, `${side} ${last} ${c.stop}`);
  }
  console.log('smart stop first cap: ok');
}

// ---- 22 Dec 2026: "should be under that range" — SOXS 3-minute, 11:14 ET, bought 38.86; the owner drew it just under 38.465 ----
{
  const { smartStops, planSmartStop, pullbackEdge } = await import('../src/lib/chart/smartStop.ts');
  const t1 = Date.parse('2026-12-22T14:30:00Z');   // 9:30 ET; h/l/c as the feeds had them, 11:00 on from Webull's 1-minute bars
  const rows = [[37.95, 39.04, 37.94, 38.51], [38.51, 38.87, 38.44, 38.49], [38.48, 38.51, 37.81, 38.23], [38.23, 38.59, 38.17, 38.55], [38.54, 38.83, 38.4, 38.53], [38.53, 38.77, 38.37, 38.67], [38.67, 38.97, 38.62, 38.9], [38.89, 39.07, 38.42, 39], [39, 39.3, 38.91, 38.94], [38.94, 38.99, 38.7, 38.89], [38.89, 39.29, 38.86, 39.16], [39.16, 39.41, 39.13, 39.32], [39.33, 39.44, 39.09, 39.41], [39.41, 39.42, 39.17, 39.19], [39.17, 39.56, 39.09, 39.31], [39.31, 39.32, 38.86, 38.87], [38.88, 38.97, 38.76, 38.83], [38.83, 38.86, 38.4, 38.66], [38.65, 38.87, 38.55, 38.61], [38.61, 38.7, 38.44, 38.56], [38.59, 38.75, 38.52, 38.56], [38.56, 38.9, 38.52, 38.87], [38.87, 38.93, 38.67, 38.68], [38.68, 38.86, 38.59, 38.71], [38.71, 38.77, 38.67, 38.7], [38.7, 38.78, 38.31, 38.35], [38.34, 38.35, 38.15, 38.34], [38.35, 38.67, 38.32, 38.52], [38.54, 38.84, 38.52, 38.78], [38.79, 38.9, 38.74, 38.82], [38.8, 38.86, 38.51, 38.62], [38.63, 38.67, 38.465, 38.57], [38.6, 38.8, 38.57, 38.76], [38.76, 38.87, 38.74, 38.84], [38.84, 38.89, 38.77, 38.86]];
  const view = rows.map(([o, h, l, c], i) => ({ t: t1 + i * 180_000, o, h, l, c, v: 1000 }));
  const daily = Array.from({ length: 40 }, (_, i) => ({ t: t1 - (40 - i) * 86_400_000, o: 38, h: 42, l: 34, c: 38, v: 1 }));
  const sm = smartStops({ view, daily, kind: 'intraday', today: null, bdrd: [], last: 38.86 });
  const typed = () => ({ ok: true as const, side: 'long' as const, stop: 37.63, names: ['halfway into the pre-market range'], zone: [37.6, 37.7] as [number, number], dist: 1.23, pct: 3.17, atrs: 0.14, past: 0, kind: 'break' });
  const p = planSmartStop({ smart: { ...sm, typed }, side: 'long', last: 38.86, avg: 38.86, had: null });
  assert.equal(sm.pull.long, 38.465);
  assert.ok(p.ok && p.r.stop === 38.43 && /pullback low/.test(p.where), JSON.stringify(p));
  // Undercut by the forming candle: that low is gone, so the candle cap decides.
  const cut = [...view.slice(0, -1), { ...view[view.length - 1], l: 38.4 }];
  assert.notEqual(pullbackEdge(cut, sm.atrC, 'long', 38.86), 38.465);
  // Upside down, a short gets the mirror image.
  const flip = view.map(b => ({ ...b, o: 80 - b.o, c: 80 - b.c, h: 80 - b.l, l: 80 - b.h }));
  assert.ok(Math.abs(pullbackEdge(flip, sm.atrC, 'short', 80 - 38.86)! - (80 - 38.465)) < 1e-9);
  // The rules' own stop is kept when it is nearer.
  const near = planSmartStop({ smart: { ...sm, typed: () => ({ ...typed(), stop: 38.63, dist: 0.23 }) }, side: 'long', last: 38.86, avg: 38.86, had: null });
  assert.ok(near.ok && near.r.stop === 38.63, JSON.stringify(near));
  console.log('smart stop pullback low: ok', p.ok && p.where, 'candle', sm.atrC?.toFixed(2));
}
// Shares first, price second (owner, 24 Dec 2026): 500 held, the stop on 250.
{ const { sharesFirst, workingStop, matchStops } = await import('../src/lib/chart/smartStop');
  const st = (stop: number, qty: number, filled = 0) => ({ type: 'stop', stop, qty, filled });
  assert.deepEqual(workingStop([st(6.33, 250), { type: 'limit', stop: null, qty: 500 }], true), { at: 6.33, qty: 250 });
  assert.deepEqual(workingStop([st(6.3, 250), st(6.4, 300, 50)], true), { at: 6.4, qty: 500 }); assert.deepEqual(workingStop([], true), { at: null, qty: null });
  const move = { ok: true as const, kind: null, be: null, where: '6.38 (below the last candle)', r: { ok: true as const, side: 'long' as const, stop: 6.38, names: ['the last candle'], zone: [6.38, 6.38] as [number, number], dist: 0.03, pct: 0.5, atrs: 0, past: 0 } };
  const leg = (name: string, qty: number, had: number | null, stopQty: number | null) => ({ name, qty, had, stopQty, plan: move as import('../src/lib/chart/smartStop').StopPlan });
  const [a] = sharesFirst([leg('TS', 500, 6.33, 250)], 6.41); assert.ok(a.plan.ok && a.plan.fix && a.plan.r.stop === 6.33 && a.plan.where === '6.33 (same price, 250 → 500 shares)', JSON.stringify(a.plan));
  const same = [leg('TS', 500, 6.33, 500), leg('WB', -200, 6.5, 200)]; assert.equal(sharesFirst(same, 6.41), same);              // shares right: the normal step
  const both = sharesFirst([leg('TS', 750, 6.38, 500), leg('WB', 500, 6.38, 500)], 6.5); assert.ok(both[0].plan.ok && both[0].plan.fix && !both[1].plan.ok);   // FLNC, 9:26 today
  const none = matchStops(sharesFirst([leg('TS', 500, 6.33, 250), leg('WB', 100, null, null)], 6.41), 6.41); assert.ok(none[1].plan.ok && none[1].plan.r.stop === 6.33);   // the account with no stop takes that same price
  const down = sharesFirst([leg('TS', 100, 6.33, 250)], 6.41); assert.ok(down[0].plan.ok && down[0].plan.fix); console.log('shares first: ok'); }

// Break-even is never passed over or overshot (owner, 24 Dec 2026: "it went right past break even"): that day's own presses.
{
  const { planSmartStop, evenStop, offRound } = await import('../src/lib/chart/smartStop.ts');
  const press = (side: 'long' | 'short', had: number, avg: number, last: number, steps: number[]) => {
    const no = { ok: false as const, side, why: 'none' }, st = steps.map((stop, i) => ({ n: steps.length - 1 - i, stop }));
    const p = planSmartStop({ smart: { long: no, short: no, steps: { long: st, short: st } }, side, last, avg, had });
    return p.ok ? p.r.stop : null;
  };
  assert.equal(press('long', 8.49, 8.5109, 8.54, [8.48, 8.53]), 8.51);   // MSTZ 10:15:21 went to 8.52
  assert.equal(press('long', 6.38, 6.40, 6.50, [6.38, 6.43]), 6.39);     // FLNC 9:26:30 went to 6.43
  assert.equal(press('long', 6.39, 6.40, 6.50, [6.38, 6.43]), 6.43);     // the press after break-even walks on
  assert.equal(press('short', 8.55, 8.5091, 8.47, [8.56, 8.48]), 8.51); assert.equal(press('short', 6.42, 6.40, 6.30, [6.42, 6.36]), 6.41);
  let n = 0;
  for (const side of ['long', 'short'] as const) for (let c = 200; c < 9000; c += 0.37) {
    const s = side === 'long' ? 1 : -1, avg = c / 100, be = evenStop(avg, side);
    assert.ok(s * (be - avg) <= 0.00501 && s * (avg - be) <= 0.01501, `${side} ${avg} ${be}`); assert.equal(offRound(be, side), be);   // the server leaves it alone
    // From any stop short of it, with a next step past it: this press stops at break-even.
    for (const back of [0.01, 0.02, 0.05]) { const had = Math.round((be - s * back) * 100) / 100, next = Math.round((be + s * 0.04) * 100) / 100; assert.equal(press(side, had, avg, next + s * 0.2, [next]), be); n++; }
  }
  console.log(`break-even: ok (${n} presses)`);
}

// Small candles: the stop sits just under the candle, not up to 4 cents lower (owner, 24 Dec 2026: "stops arent following candles"; MSTZ 10:24).
{
  const { candleStops, withForming, dodgeRound } = await import('../src/lib/chart/smartStop.ts');
  const t0 = Date.parse('2026-12-24T17:15:00Z'), bar = (i: number, o: number, h: number, l: number, c: number) => ({ t: t0 + i * 180_000, o, h, l, c, v: 1 });
  const done = [bar(0, 8.55, 8.5503, 8.48, 8.4877), bar(1, 8.4699, 8.495, 8.4667, 8.495), bar(2, 8.5199, 8.58, 8.5199, 8.5774)], now = bar(3, 8.5801, 8.5801, 8.5501, 8.58);
  const of = (atrC: number) => Object.fromEntries(withForming(candleStops(done, atrC, 'long', 8.58), now, atrC, 'long', 8.58).map(x => [x.n, x.stop]));
  const a = of(0.06); console.log('small candles', a);
  assert.equal(a[2], 8.46); assert.equal(a[1], 8.51); assert.equal(a[0], 8.53);
  assert.equal(of(0.3)[1], 8.48);   // big candles keep the 3 / 8 rule
  for (const side of ['long', 'short'] as const) for (let c = 500; c < 6000; c++) {
    const p = dodgeRound(c / 100, side, 0.06), d = Math.round((side === 'long' ? 1 : -1) * (c - p * 100));
    assert.ok(d >= 0 && d <= 2 && Math.round(p * 100) % 5 !== 0, `${side} ${c} ${p}`);
  }
  console.log('small candles: ok');
}
