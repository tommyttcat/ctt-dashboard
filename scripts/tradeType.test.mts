/* scripts/tradeType.test.mts — the first Smart STP by trade type: break / turn / curl (lib/chart/tradeType). */
import assert from 'node:assert/strict';
import { typedStop } from '../src/lib/chart/tradeType';
import type { Bar, DayLevels } from '../src/lib/chart/indicators';

const T0 = Date.parse('2026-12-04T14:30:00Z');   // 9:30 ET
// Candles from (open, high, low, close) rows, 3 minutes apart, starting at 9:30 ET (negative index = pre-market).
const bars = (rows: [number, number, number, number][], start = 0): Bar[] => rows.map(([o, h, l, c], i) => ({ t: T0 + (start + i) * 180_000, o, h, l, c, v: 1000 }));
const day = (x: Partial<DayLevels>): DayLevels => ({ date: '2026-12-04', orh: null, orl: null, pmh: null, pml: null, rthOpen: null, pdh: null, pdl: null, pdc: null, atr: null, orStart: T0, ...x });
const base = { atrC: 0.3, atrD: 4 };

// BREAK: inside the pre-market range 56.50-57.82, then through its top. Stop halfway back (57.16), off to a 3/8 ending: 57.13.
let v = bars([[57.0, 57.5, 56.9, 57.4], [57.4, 57.7, 57.2, 57.6], [57.6, 57.8, 57.1, 57.3], [57.3, 57.75, 57.2, 57.7], [57.7, 58.1, 57.6, 58.0]]);
let r = typedStop({ ...base, side: 'long', view: v, entry: 57.9, last: 58.0, today: day({ pmh: 57.82, pml: 56.5 }), levels: [] });
assert.ok(r && r.kind === 'break' && r.stop === 57.13 && /pre-market range/.test(r.names[0]), JSON.stringify(r));
// Entered a long way past the top: not a break of it.
r = typedStop({ ...base, side: 'long', view: [...v, ...bars([[58.0, 58.6, 57.95, 58.5]], 5)], entry: 58.55, last: 58.5, today: day({ pmh: 57.82, pml: 56.5 }), levels: [] });
assert.ok(!r || r.kind !== 'break' || !/pre-market/.test(r.names[0]), JSON.stringify(r));

// TURN: falling into VWAP 50.00, dips to 50.02 and bounces; entry 50.10. Stop just under VWAP: 49.98.
v = bars([[51.5, 51.6, 51.2, 51.25], [51.25, 51.3, 50.9, 50.95], [50.95, 51.0, 50.6, 50.65], [50.65, 50.7, 50.3, 50.35], [50.35, 50.4, 50.02, 50.05], [50.05, 50.3, 50.04, 50.25]]);
r = typedStop({ ...base, side: 'long', view: v, entry: 50.1, last: 50.25, today: day({}), levels: [{ p: 50, name: 'VWAP', w: 1.5 }] });
assert.ok(r && r.kind === 'turn' && r.stop === 49.98 && r.names[0] === 'just under VWAP', JSON.stringify(r));
// The same dip with no level near it, and no higher high before it: no type, ⇧P falls back to the old rules.
r = typedStop({ ...base, side: 'long', view: v, entry: 50.1, last: 50.25, today: day({}), levels: [{ p: 48, name: 'VWAP', w: 1.5 }] });
assert.equal(r, null);

// CURL: up to 52.4, pulls back to 51.20 (no level there), goes on; entry 51.60. Stop under the pullback low: 51.18.
v = bars([[50.5, 51.0, 50.4, 50.95], [50.95, 51.6, 50.9, 51.55], [51.55, 52.4, 51.5, 52.3], [52.3, 52.35, 51.8, 51.85], [51.85, 51.9, 51.2, 51.3], [51.3, 51.7, 51.25, 51.65]]);
r = typedStop({ ...base, side: 'long', view: v, entry: 51.6, last: 51.65, today: day({}), levels: [{ p: 50.2, name: 'VWAP', w: 1.5 }] });
assert.ok(r && r.kind === 'curl' && r.stop === 51.18, JSON.stringify(r));

// Short CURL, the video's BA trade: down, bounce to 167.40 fails, short 166.94. Stop just over the bounce high: 167.42.
v = bars([[169, 169.1, 168.2, 168.3], [168.3, 168.4, 167.0, 167.1], [167.1, 167.4, 166.9, 167.35], [167.35, 167.4, 167.0, 167.05], [167.05, 167.1, 166.8, 166.85]]);
r = typedStop({ ...base, side: 'short', view: v, entry: 166.94, last: 166.85, today: day({}), levels: [{ p: 170, name: 'VWAP', w: 1.5 }] });
assert.ok(r && r.kind === 'curl' && r.stop === 167.42 && r.side === 'short', JSON.stringify(r));

// Entry not traded today (an old position), or a stop more than a day's range away: nothing.
assert.equal(typedStop({ ...base, side: 'long', view: v, entry: 140, last: 166.85, today: day({}), levels: [] }), null);
r = typedStop({ ...base, atrD: 0.1, side: 'long', view: bars([[50.5, 51.0, 50.4, 50.95], [50.95, 51.6, 50.9, 51.55], [51.55, 52.4, 51.5, 52.3], [52.3, 52.35, 51.8, 51.85], [51.85, 51.9, 51.2, 51.3], [51.3, 51.7, 51.25, 51.65]]), entry: 51.6, last: 51.65, today: day({}), levels: [] });
assert.equal(r, null);
console.log('tradeType: ok');
