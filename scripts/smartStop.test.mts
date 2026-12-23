// scripts/smartStop.test.mts — where a smart stop goes, and how many shares (lib/chart/smartStop).
import assert from 'node:assert/strict';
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

// ---- 22 Dec 2026: "smart stops need to see these levels too" — a stop in front of a big waiting order goes just past it ----
{
  const { planSmartStop, pastWall, PULL_MAX, WALL_NEAR } = await import('../src/lib/chart/smartStop.ts');
  const b = (price: number, size = 31000) => ({ side: 'b' as const, price, size }), a = (price: number, size = 31000) => ({ side: 'a' as const, price, size });
  assert.equal(pastWall(38.47, 'long', 38.86, 0.24, [b(38.4)])!.stop, 38.38);
  assert.equal(pastWall(38.33, 'long', 38.86, 0.24, [b(38.4)]), null, 'already past it');
  assert.equal(pastWall(38.63, 'long', 38.86, 0.24, [b(38.2)]), null, 'too far to move');
  assert.equal(pastWall(38.47, 'long', 38.86, 0.24, [b(38.4, 1200)]), null, 'too small');
  assert.equal(pastWall(38.47, 'long', 38.86, 0.24, [a(38.4)]), null, 'sellers do not hold up a long');
  assert.equal(pastWall(38.47, 'long', 38.86, null, [b(38.4)]), null);
  assert.equal(pastWall(39.22, 'short', 38.86, 0.24, [a(39.3)])!.stop, 39.32);
  // Two neighbours: past both, never left in front of the second; and still within the limit from where it started.
  { const w = pastWall(37.33, 'long', 37.5, 0.24, [b(37.31, 37000), b(37.25, 35000)])!; assert.ok(w.stop < 37.25 && 37.33 - w.stop <= WALL_NEAR * 0.24 + 1e-9 && w.wall.size === 37000, JSON.stringify(w)); }
  { const w = pastWall(37.33, 'long', 37.5, 0.24, [b(37.31, 37000), b(37.15, 35000)])!; assert.ok(w.stop > 37.15 && w.stop < 37.31, JSON.stringify(w)); }
  const mk = (stop: number) => ({ ok: true as const, side: 'long' as const, stop, names: ['the last pullback low'], zone: [stop, stop] as [number, number], dist: 38.7 - stop, pct: 1, atrs: 0.1, past: 0 });
  const plan = (had: number | null, walls: ReturnType<typeof b>[]) => planSmartStop({ smart: { long: mk(38.47), short: mk(38.47), atrC: 0.24, walls: () => walls, steps: { long: [{ n: 2, stop: 38.53 }, { n: 1, stop: 38.63 }], short: [] } }, side: 'long', last: 38.7, avg: 38.2, had });
  let p = plan(null, [b(38.4)]); assert.ok(p.ok && p.r.stop === 38.38 && /31K buy orders at 38\.40/.test(p.where), JSON.stringify(p));
  p = plan(null, []); assert.ok(p.ok && p.r.stop === 38.47, 'no book, as before');
  // The walk: past the order first, and there it stays while the order is close (23 Dec 2026).
  const seen: number[] = []; let had = 38.3;
  for (let i = 0; i < 6; i++) { const q = plan(had, [b(38.5)]); if (!q.ok) break; assert.ok(q.r.stop > had); had = q.r.stop; seen.push(had); }
  assert.deepEqual(seen, [38.48]);
  // "smart stops still skipping order levels" (owner, 22 Dec 2026): a stop behind a big order is not walked up in front of it.
  const stuck = plan(38.58, [b(38.6)]); assert.ok(!stuck.ok && stuck.already && /38\.58 stays behind 31K buy orders at 38\.60/.test(stuck.why), JSON.stringify(stuck));
  // SOXS, 12:54 MT: long from 37.98 / 37.97, stop 37.93, 34K buyers at 37.96, last about 38.05. It went to break-even, in front of them.
  const soxs = (had: number, avg: number, last: number, walls: ReturnType<typeof b>[], steps: { n: number; stop: number }[]) => planSmartStop({ smart: { long: mk(37.83), short: mk(37.83), atrC: 0.15, walls: () => walls, steps: { long: steps, short: [] } }, side: 'long', last, avg, had });
  for (const avg of [37.98, 37.97]) {
    const q = soxs(37.93, avg, 38.05, [b(37.96, 33716)], [{ n: 2, stop: 37.88 }, { n: 1, stop: 37.98 }]);
    assert.ok(!q.ok && /34K buy orders at 37\.96/.test(q.why), JSON.stringify(q));
    const free = soxs(37.93, avg, 38.05, [], [{ n: 2, stop: 37.88 }, { n: 1, stop: 38.03 }]); assert.ok(free.ok && free.r.stop === avg, 'no order there: break-even as before');
  }
  // An order level is a step of its own on the way up; the candle after it comes once the price is two candles off.
  const via = soxs(37.93, 37.9, 38.24, [b(38.04, 71000)], [{ n: 2, stop: 38.13 }]); assert.ok(via.ok && via.r.stop === 38.03 && /71K buy orders at 38\.04/.test(via.where), JSON.stringify(via));
  const stay = soxs(38.03, 37.9, 38.24, [b(38.04, 71000)], [{ n: 2, stop: 38.13 }]); assert.ok(!stay.ok && /stays behind 71K/.test(stay.why), JSON.stringify(stay));
  const on = soxs(38.03, 37.9, 38.4, [b(38.04, 71000)], [{ n: 2, stop: 38.13 }]); assert.ok(on.ok && on.r.stop === 38.13);
  // SOXL, 23 Dec 2026 12:52 MT: stop 38.63 behind the buyers at 38.68; the next press went to 38.78, out in front of them.
  const soxl = (had: number, last: number, w: number) => planSmartStop({ smart: { long: mk(38.63), short: mk(38.63), atrC: 0.17, walls: () => [b(w, 37000)], steps: { long: [{ n: 1, stop: 38.63 }, { n: 0, stop: 38.78 }], short: [] } }, side: 'long', last, avg: 38.845, had });
  { const q = soxl(38.63, 38.85, 38.68); assert.ok(!q.ok && /38\.63 stays behind 37K buy orders at 38\.68/.test(q.why), JSON.stringify(q)); }
  { const q = soxl(38.63, 38.89, 38.7); assert.ok(q.ok && q.r.stop === 38.68, JSON.stringify(q)); }      // the order moved up: the stop follows, still behind it, not to break-even
  { const q = soxl(38.63, 39.1, 38.68); assert.ok(q.ok && q.r.stop > 38.68, JSON.stringify(q)); }         // the price has run: the walk goes on
  { const m = { ...mk(39.07), side: 'short' as const }; const q = planSmartStop({ smart: { long: m, short: m, atrC: 0.17, walls: () => [a(39.02, 37000)], steps: { long: [], short: [{ n: 0, stop: 38.92 }] } }, side: 'short', last: 38.85, avg: 38.8, had: 39.07 }); assert.ok(!q.ok && /sell orders at 39\.02/.test(q.why), JSON.stringify(q)); }
  // "then the bars / key levels in between": the picture's levels at 38.85, one a press; and "unless its a big jump".
  { const go = (had: number, last: number) => planSmartStop({ smart: { long: mk(38.63), short: mk(38.63), atrC: 0.17, walls: () => [b(38.695, 37000), { ...b(38.6, 1500), small: true }], keys: [{ price: 38.76, name: 'BDRD 2' }, { price: 38.725, name: 'BDRD 3m (chart)' }, { price: 38.7, name: 'BDRD 15' }, { price: 38.58, name: 'PDH' }], steps: { long: [{ n: 0, stop: 38.78 }], short: [] } }, side: 'long', last, avg: 38.3, had });
    const seen: string[] = []; let h = 38.53;
    for (let k = 0; k < 9; k++) { const q = go(h, 38.88); if (!q.ok) break; assert.ok(q.r.stop > h); h = q.r.stop; seen.push(`${h} ${q.r.names.join(' + ')}`); }
    console.log('steps', seen);
    assert.ok(/^38\.6[78] .*37K/.test(seen[0]) && seen.some(x => /BDRD 2$/.test(x)) && seen.at(-1)!.startsWith('38.78'), seen.join());
    const q = go(38.23, 38.88); assert.ok(q.ok && q.r.stop === 38.68, JSON.stringify(q)); }   // far behind: past PDH, straight to the closest group (all within 1-2 cents of the 37K)
  // Two levels well apart: one a press on a normal move, the closest at once on a big one. Longs and shorts, any levels: always closer, never past the price, always ends.
  { const two = (had: number, last: number) => planSmartStop({ smart: { long: mk(37), short: mk(37), atrC: 0.2, walls: () => [], keys: [{ price: 38.52, name: 'BDRD 15' }, { price: 38.72, name: 'BDRD 2' }], steps: { long: [{ n: 0, stop: 38.77 }], short: [] } }, side: 'long', last, avg: 37, had });
    const n = two(38.42, 38.85), j = two(38.1, 38.85);
    assert.ok(n.ok && /BDRD 15/.test(n.where), JSON.stringify(n)); assert.ok(j.ok && j.r.stop === 38.77, JSON.stringify(j)); }
  // SOXL, 23 Dec 2026 (owner: "smart stops skipped the candles"). 13:52: this candle's low 39.335, buyers at 39.39; 13:56: low 40.163, buyers at 40.19 and 40.30.
  { const at = (had: number, last: number, atrC: number, w: number[], st: { n: number; stop: number }[]) => planSmartStop({ smart: { long: mk(had), short: mk(had), atrC, walls: () => w.map(p => b(p, 29000)), keys: [], steps: { long: st, short: [] } }, side: 'long', last, avg: 39, had });
    let q = at(39.23, 39.52, 0.17, [39.39], [{ n: 1, stop: 39.13 }, { n: 0, stop: 39.32 }]); assert.ok(q.ok && q.r.stop === 39.32 && /this candle/.test(q.where), JSON.stringify(q));
    q = at(39.32, 39.52, 0.17, [39.39], [{ n: 1, stop: 39.13 }, { n: 0, stop: 39.32 }]); assert.ok(!q.ok, JSON.stringify(q));   // as close as the candle allows
    q = at(39.38, 40.39, 0.2, [40.19, 40.3], [{ n: 1, stop: 39.73 }, { n: 0, stop: 40.13 }]); assert.ok(q.ok && q.r.stop === 39.73 && /last candle/.test(q.where), JSON.stringify(q));   // far behind: under the last candle
    q = at(39.73, 40.39, 0.2, [40.19, 40.3], [{ n: 1, stop: 39.73 }, { n: 0, stop: 40.13 }]); assert.ok(q.ok && q.r.stop === 40.13, JSON.stringify(q)); }
  for (let i = 0; i < 6000; i++) {
    const long = i % 2 === 0, sg = long ? 1 : -1, c = (x: number) => Math.round(x * 100) / 100, last = c(5 + (i % 311) * 0.41), A = last * (0.002 + (i % 9) / 1200), at = (k: number) => c(last - sg * A * k);
    const W = [0.4 + (i % 7) / 4, 0.9 + (i % 5) / 3, 0.2 + (i % 11) / 5].map((k, m) => ({ side: long ? 'b' as const : 'a' as const, price: at(k), size: 3000 * (m + 1), small: m === 2 }));
    const keys = [0.3 + (i % 13) / 6, 0.7 + (i % 17) / 9, 1.5 + (i % 3)].map((k, m) => ({ price: at(k), name: `K${m}` })), sd = long ? 'long' as const : 'short' as const;
    const S = [{ n: 1, stop: dodgeRound(at(0.8 + (i % 4) / 3), sd) }, { n: 0, stop: dodgeRound(at(0.5), sd) }];
    let h = at(2 + (i % 19) / 4);
    for (let k = 0; ; k++) {
      assert.ok(k < 16, `${i} never ends`);
      const q = planSmartStop({ smart: { long: mk(h), short: { ...mk(h), side: 'short' as const }, atrC: A, walls: () => W, keys, steps: { long: S, short: S } }, side: sd, last, avg: at(1 + (i % 6) / 4), had: h });
      if (!q.ok) break;
      if (sg * (q.r.stop - h) <= 0.004) break;
      assert.ok(sg * (q.r.stop - S.reduce((m, x) => (sg * (x.stop - m) > 0 ? x.stop : m), S[0].stop)) <= 0.004 || /break-even/.test(q.where), `${i} inside the candle ${q.where}`);
      assert.ok(sg * (last - q.r.stop) > 0, `${i} ${sd} ${last} ${h} ${q.r.stop}`);
      h = q.r.stop;
    }
  }
  // Any book, any walk: every press is closer, never past the price, and the walk ends.
  for (let i = 0; i < 4000; i++) {
    const c = (x: number) => Math.round(x * 100) / 100, last = 38 + (i % 97) / 50, w = [b(c(last - 0.03 - (i % 23) / 60)), b(c(last - 0.05 - (i % 41) / 50))];
    const st = [{ n: 2, stop: dodgeRound(c(last - 0.12 - (i % 7) / 40), 'long') }, { n: 1, stop: dodgeRound(c(last - 0.06 - (i % 5) / 90), 'long') }];
    let h = c(last - 0.6);
    for (let k = 0; ; k++) {
      assert.ok(k < 12);
      const q = soxs(h, c(last - 0.3 + (i % 31) / 60), last, w, st);
      if (!q.ok) break;
      assert.ok(q.r.stop > h && q.r.stop < last, `${i} ${h} ${q.r.stop}`);
      h = q.r.stop;
    }
  }
  for (let i = 0; i < 6000; i++) {
    const side = i % 2 ? 'long' as const : 'short' as const, sg = side === 'long' ? 1 : -1, last = Math.round((2 + (i % 400) * 0.37) * 100) / 100, atrC = last * (0.002 + (i % 13) / 900);
    const at = Math.round((last - sg * atrC * (0.3 + (i % 11) / 6)) * 100) / 100, w = Math.round((last - sg * atrC * (0.2 + (i % 17) / 8)) * 100) / 100;
    const r = pastWall(at, side, last, atrC, [side === 'long' ? b(w) : a(w)]);
    if (r) assert.ok(sg * (at - r.stop) > 0 && sg * (at - r.stop) <= WALL_NEAR * atrC + 1e-9 && sg * (w - r.stop) > 0 && sg * (last - r.stop) <= PULL_MAX * atrC + 1e-9 && Math.round(r.stop * 100) % 5 !== 0, `${side} ${last} ${at} ${w} ${r.stop}`);
  }
  console.log('smart stop order book: ok');
}
