// Support / resistance from waiting orders. Run: npx tsx scripts/book.test.mts
import assert from 'node:assert/strict';
import { BOOK, WallWatch, shares, slimBook, stepFor, type Book } from '../src/lib/chart/book';
assert.deepEqual(slimBook({ Bids: [{ Price: '37.21', TotalSize: '1800' }, { Price: '', TotalSize: '5' }], Asks: [] }), { b: [[37.21, 1800]], a: [] });
assert.equal(slimBook({ Heartbeat: 1 }), null);
assert.deepEqual([stepFor(4), stepFor(37), stepFor(190), stepFor(640)], [0.01, 0.1, 0.5, 2.5]);
// SOXL as TradeStation sent it, 22 Dec 2026 11:51 ET (the smaller sizes filled in).
const real: Book = { b: [[37.21, 1800], [37.19, 400], [37.18, 400], [37.15, 300], [37.12, 200], [37.1, 700], [37.05, 500], [37, 200], [36.97, 300]], a: [[37.22, 1600], [37.23, 2500], [37.25, 500], [37.28, 300], [37.32, 6200], [37.34, 800], [37.4, 200], [37.5, 700]] };
const w = new WallWatch();
assert.deepEqual(w.next(real, 0), []);                                                   // just seen: not yet
const a = w.next(real, BOOK.holdMs);
assert.deepEqual(a.map(x => [x.side, x.price, x.size, x.earlier]), [['b', 37.1, 1200, false], ['b', 37.05, 700, false], ['a', 37.32, 7000, false], ['a', 37.5, 700, false]]);   // the quote (37.21 / 37.22) is not a level
w.next(real, BOOK.keepMs);
assert.deepEqual(w.memory().map(k => [k.side, k.price, k.size]), [['a', 37.32, 7000]]);
// Price drops: 37.3-37.4 leaves the feed, and stays as "earlier".
const lower: Book = { b: [[36.9, 900], [36.7, 900]], a: [[36.92, 500], [37.05, 900], [37.15, 100]] };
const e = w.next(lower, 20_000).find(x => x.earlier)!;
assert.deepEqual([e.side, e.price, e.size], ['a', 37.32, 7000]);
// Two a side: the nearest big one and the biggest of the rest; when one is pulled, the next takes its place.
const two: Book = { b: [[36.9, 900], [36.7, 9000], [36.45, 3000], [36.2, 20000]], a: [[36.92, 500], [37.05, 2500], [37.25, 3000], [37.35, 6000], [37.45, 2100]] };
const px = (x: ReturnType<WallWatch['next']>, s: string) => x.filter(y => y.side === s).map(y => y.price);
const d = new WallWatch(); d.next(two, 0); const t = d.next(two, 5000);
assert.deepEqual([px(t, 'b'), px(t, 'a')], [[36.7, 36.45, 36.2], [37.05, 37.35, 37.45]]);   // bids: nothing big past 36.2, so the next biggest fills in
const swap = (p0: number, z0: number): Book => ({ b: two.b, a: two.a.map(([p, z]) => [p, p === p0 ? z0 : z] as [number, number]) });
assert.deepEqual(px(d.next(swap(37.05, 1200), 6000), 'a'), [37.05, 37.35, 37.45]);     // shrinks: no jump
assert.deepEqual(px(d.next(swap(37.25, 8000), 7000), 'a'), [37.05, 37.35, 37.45]);     // another a little bigger: no jump
assert.deepEqual(px(d.next(swap(37.25, 9500), 8000), 'a'), [37.05, 37.25, 37.35]);     // half as big again: it takes over, the other is now the one further out
assert.deepEqual(px(d.next({ b: two.b, a: two.a.filter(([p]) => p !== 37.05) }, 9000), 'a'), [37.25, 37.35, 37.45]);   // pulled
// A third a side: the biggest one further out than both; with no big one out there, the next biggest; never one past farPct.
const deep: Book = { b: [[36.9, 2500], [36.7, 9000], [36.5, 3000], [36.2, 5000], [36.0, 4000], [33, 8000]], a: [[36.92, 500], [37.05, 2500], [37.25, 3000], [37.35, 6000], [37.6, 900]] };
const f = new WallWatch(); f.next(deep, 0); const f1 = f.next(deep, 5000);
assert.deepEqual([px(f1, 'b'), px(f1, 'a')], [[36.7, 36.2, 36], [37.05, 37.25, 37.35]]);
f.next(deep, BOOK.keepMs + 1);
const near: Book = { b: [[36.88, 2500], [36.7, 9000], [36.6, 700]], a: deep.a };   // the feed now stops at 36.6
const f2 = f.next(near, BOOK.keepMs + 2000).filter(x => x.side === 'b');
assert.deepEqual(f2.map(x => [x.price, x.earlier]).at(-1), [36, true]);   // the far one is remembered
// The wall behind a small level shows beside it.
const wall: Book = { b: [[36.22, 300], [36.12, 2600], [36.0, 95000]], a: [[36.24, 300], [36.34, 8700]] };
const g = new WallWatch(); g.next(wall, 0); assert.deepEqual(px(g.next(wall, 5000), 'b'), [36.12, 36]);
// A reload keeps it; back in view with the order gone, or price through it, it goes.
const kept = JSON.parse(JSON.stringify(w.memory()));
const back: Book = { b: [[37.2, 900]], a: [[37.22, 400], [37.32, 200], [37.45, 900]] };
assert.ok(!new WallWatch(kept).next(back, 0).length);
const through: Book = { b: [[37.6, 900]], a: [[37.62, 400]] };
assert.ok(!new WallWatch(kept).next(through, 0).length);
assert.equal(new WallWatch(kept).next(lower, 0).length, 1);
assert.deepEqual(new WallWatch().next({ b: [[1, 9e5]], a: [] }, 9e9), []);
assert.deepEqual([shares(700), shares(6200), shares(28000), shares(1000), shares(1.25e6)], ['700', '6.2K', '28K', '1K', '1.3M']);
console.log('book ok');
// ---- the ladder: fixed steps, one steady line a side ----
{
  const { Ladder, LADDER } = await import('../src/lib/chart/book');
  const B = (x: { near?: number; mid?: number; far?: number; a?: number } = {}): Book => ({ b: [[36.92, 900], [36.85, x.near ?? 3000], [36.72, x.mid ?? 12000], [36.61, 700], [36.5, x.far ?? 9000], [36.41, 300]], a: [[36.94, 500], [37.05, 2500], [37.15, x.a ?? 20000], [37.25, 900], [37.35, 6000]] });
  const line = (v: ReturnType<InstanceType<typeof Ladder>['next']>, s: string) => v.lines.find(l => l.side === s)?.price;
  const L = new Ladder(); let v = L.next(B(), 0), t = 0;
  assert.deepEqual([line(v, 'b'), line(v, 'a')], [36.72, 37.15]);                 // up at once on the first book
  // A minute of sizes flickering ±40% each second: the line never moves and the bars keep their places.
  const spots = v.rungs.map(r => r.key).sort().join();
  for (let i = 0; i < 60; i++) { t += 1000; const k = i % 2 ? 1.4 : 0.6; v = L.next(B({ mid: 12000 * k, far: 9000 * (2 - k), near: 3000 * k }), t); assert.equal(line(v, 'b'), 36.72); assert.equal(v.rungs.map(r => r.key).sort().join(), spots); }
  const mid = v.rungs.find(r => r.key === 'b367')!; assert.ok(mid.size > 10_000 && mid.size < 14_000);   // evened out
  // Another step half as big again takes over, but only after holding it for a while.
  const t0 = t; let moved = 0;
  while (!moved && t < t0 + 60_000) { t += 1000; if (line(L.next(B({ far: 30_000 }), t), 'b') === 36.5) moved = t - t0; }
  assert.ok(moved >= LADDER.takeoverMs && moved < 40_000, String(moved));
  // The orders pulled: the line goes to the next strongest within seconds.
  const t1 = t; let left = 0;
  while (!left && t < t1 + 60_000) { t += 1000; if (line(L.next(B({ far: 200 }), t), 'b') === 36.72) left = t - t1; }
  assert.ok(left > 0 && left <= 12_000, String(left));
  // Price drops: red steps out of the feed's reach stay, fainter; a stray order far out doesn't wipe them.
  const low: Book = { b: [[36.7, 900], [36.5, 9000]], a: [[36.72, 500], [36.85, 900], [38.1, 100]] };
  v = L.next(low, t += 1000);
  assert.deepEqual([v.rungs.find(r => r.key === 'a371')?.earlier, line(v, 'a')], [true, 37.15]);
  // Price trades through it: gone.
  v = L.next({ b: [[37.6, 900], [37.4, 4000]], a: [[37.62, 400], [37.8, 5000]] }, t += 1000);
  assert.ok(!v.rungs.some(r => r.key === 'a371') && line(v, 'a') !== 37.15);
  // Traded through inside its own step (buyers at 36.78, price now 36.73): the line and the bar go at once.
  { const T = new Ladder(); assert.equal(line(T.next({ b: [[36.79, 100], [36.78, 12000], [36.5, 4000]], a: [[36.81, 400], [37.1, 5000]] }, 0), 'b'), 36.78);
    const w = T.next({ b: [[36.68, 300], [36.5, 4000]], a: [[36.74, 400], [37.1, 5000]] }, 1000); assert.notEqual(line(w, 'b'), 36.78); assert.ok(!w.rungs.some(r => r.key === 'b367')); }
  assert.deepEqual(new Ladder().next({ b: [], a: [] }, 0).rungs, []);
  console.log('ladder ok');
}
// ---- the smart stop reads the levels that stand out on the chart ----
{
  const { Ladder, bigLevels } = await import('../src/lib/chart/book');
  const v = new Ladder().next({ b: [[36.92, 900], [36.85, 3000], [36.72, 12000], [36.61, 700], [36.5, 9000], [36.44, 4500]], a: [[36.94, 500], [37.05, 2500], [37.15, 20000]] }, 0);
  assert.deepEqual(bigLevels(v).filter(w => !w.small).map(w => [w.side, w.price, w.size]), [['b', 36.72, 12000], ['b', 36.5, 9000], ['b', 36.44, 4500], ['a', 37.15, 20000]]);
  for (const l of v.lines) assert.ok(bigLevels(v).some(w => w.price === l.price && w.side === l.side));
  assert.deepEqual(bigLevels({ rungs: [], lines: [], scale: 1 }), []);
  assert.ok(bigLevels(v).some(w => w.small && w.price === 37.05)); // the smaller bars come along, marked
  console.log('bigLevels ok');
}
