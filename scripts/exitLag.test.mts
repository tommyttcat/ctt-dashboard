/* scripts/exitLag.test.mts — the Trade panel's exit-lag correction (lib/broker/exitLag). */
import assert from 'node:assert/strict';
import { ExitLag, type Fill } from '../src/lib/broker/exitLag';

const L = (o: Record<string, number>) => new Map(Object.entries(o));
const sell = (id: string, qty: number): Fill => ({ id, symbol: 'SOXL', side: 'sell', qty, at: 0 });
const out = (m: Map<string, number>) => Object.fromEntries(m);

// Flatten 100: the list still shows 100 → flat until the list moves, then nothing to correct.
let x = new ExitLag();
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [])), {});
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [sell('1', 100)])), { SOXL: 0 });
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [sell('1', 100)])), { SOXL: 0 });
assert.deepEqual(out(x.apply(L({}), [sell('1', 100)])), {});

// The list had already moved when the fill first showed: nothing taken off (never twice).
x = new ExitLag();
x.apply(L({ SOXL: 200 }), []);
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [sell('2', 100)])), {});
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [sell('2', 100)])), {});

// Half sold while the list lags: 200 → 100, then the list catches up to 100.
x = new ExitLag();
x.apply(L({ SOXL: 200 }), []);
assert.deepEqual(out(x.apply(L({ SOXL: 200 }), [sell('3', 100)])), { SOXL: 100 });
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [sell('3', 100)])), {});

// Page opened mid-lag (no read before): no guess. A buy (an add) is never taken as an exit. Never past flat.
x = new ExitLag();
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [sell('4', 100)])), {});
x = new ExitLag(); x.apply(L({ SOXL: 100 }), []);
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [{ id: '5', symbol: 'SOXL', side: 'buy', qty: 100, at: 0 }])), {});
x = new ExitLag(); x.apply(L({ SOXL: 100 }), []);
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [sell('6', 300)])), { SOXL: 0 });

// The fill ages out of the server's window while the list still lags: the correction ends.
x = new ExitLag(); x.apply(L({ SOXL: 100 }), []);
x.apply(L({ SOXL: 100 }), [sell('7', 100)]);
assert.deepEqual(out(x.apply(L({ SOXL: 100 }), [])), {});

// A short covered: -100 → flat.
x = new ExitLag(); x.apply(L({ SOXS: -100 }), []);
assert.deepEqual(out(x.apply(L({ SOXS: -100 }), [{ id: '8', symbol: 'SOXS', side: 'buy', qty: 100, at: 0 }])), { SOXS: 0 });

console.log('exit lag: ok');
