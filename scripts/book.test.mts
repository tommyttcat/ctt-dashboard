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
assert.deepEqual(a.map(x => [x.side, x.price, x.size, x.earlier]), [['b', 37.1, 1200, false], ['a', 37.32, 7000, false]]);   // the quote (37.21 / 37.22) is not a level
w.next(real, BOOK.keepMs);
assert.deepEqual(w.memory().map(k => [k.side, k.price, k.size]), [['a', 37.32, 7000]]);
// Price drops: 37.3-37.4 leaves the feed, and stays as "earlier".
const lower: Book = { b: [[36.9, 900], [36.7, 900]], a: [[36.92, 500], [37.05, 900], [37.15, 100]] };
const e = w.next(lower, 20_000).find(x => x.earlier)!;
assert.deepEqual([e.side, e.price, e.size], ['a', 37.32, 7000]);
// One a side: the nearest big one, then the next when it is pulled.
const two: Book = { b: [[36.9, 900], [36.7, 9000], [36.45, 3000], [36.2, 20000]], a: [[36.92, 500], [37.05, 2500], [37.35, 6000]] };
const d = new WallWatch(); d.next(two, 0);
assert.deepEqual(d.next(two, 5000).map(x => [x.side, x.price]), [['b', 36.7], ['a', 37.05]]);
const dip = { b: two.b, a: two.a.map(([p, z]) => [p, p === 37.05 ? 2400 : z] as [number, number]) };
assert.equal(d.next(dip, 6000)[1].price, 37.05);                                              // shrinks a little: no jump
assert.equal(d.next({ b: two.b, a: two.a.filter(([p]) => p !== 37.05) }, 7000)[1].price, 37.35);   // pulled: the next one up
// A far bigger wall behind a small level wins, and stays until it is under twice the size.
const wall = (z: number): Book => ({ b: [[36.22, 300], [36.12, 2600], [36.0, z]], a: [[36.24, 300], [36.34, 8700]] });
const g = new WallWatch(); g.next(wall(95000), 0);
assert.deepEqual([g.next(wall(95000), 5000)[0].price, g.next(wall(6000), 6000)[0].price, g.next(wall(5000), 7000)[0].price, g.next(wall(6000), 8000)[0].price], [36, 36, 36.12, 36.12]);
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
