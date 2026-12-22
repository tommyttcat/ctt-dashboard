// Which resting orders get a line. Run: npx tsx scripts/book.test.mts
import assert from 'node:assert/strict';
import { BOOK, WallWatch, shares, slimBook, wallTitle, type Book } from '../src/lib/chart/book';
assert.deepEqual(slimBook({ Bids: [{ Price: '37.21', TotalSize: '1800' }, { Price: '', TotalSize: '5' }], Asks: [] }), { b: [[37.21, 1800]], a: [] });
assert.equal(slimBook({ Heartbeat: 1 }), null);
// SOXL as TradeStation sent it, 22 Dec 2026 11:51 ET (the smaller sizes filled in).
const real: Book = { b: [[37.21, 1800], [37.19, 400], [37.18, 400], [37.15, 300], [37.12, 200], [37.1, 700], [37.05, 500], [37, 200], [36.97, 300]], a: [[37.22, 1600], [37.23, 2500], [37.25, 500], [37.28, 300], [37.32, 6200], [37.34, 800], [37.4, 200], [37.5, 700]] };
const w = new WallWatch();
assert.deepEqual(w.next(real, 0), []);                                   // just seen: not yet
assert.deepEqual(w.next(real, BOOK.holdMs).map(x => [x.side, x.price]), [['b', 37.21], ['a', 37.32], ['a', 37.23]]);
const less = { ...real, a: real.a.map(([p, s]) => [p, p === 37.32 ? 1700 : s] as [number, number]) };
assert.ok(w.next(less, 4000).some(x => x.price === 37.32), 'shrinks a little: stays');
const gone = { ...real, a: real.a.filter(([p]) => p !== 37.32) };
assert.ok(!w.next(gone, 5000).some(x => x.price === 37.32), 'pulled: gone at once');
assert.ok(!w.next(real, 6000).some(x => x.price === 37.32), 'back: waits again');
assert.deepEqual(new WallWatch().next({ b: [[1, 9e5]], a: [] }, 9e9), []);
assert.deepEqual([shares(700), shares(6200), shares(28000), shares(1000), shares(1.25e6)], ['700', '6.2K', '28K', '1K', '1.3M']);
assert.equal(wallTitle({ side: 'a', price: 1, size: 6200 }), 'Asks 6.2K');
console.log('book ok');
