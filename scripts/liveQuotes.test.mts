// scripts/liveQuotes.test.mts — the shared real-time quote table round-trips and reads like Polygon's snapshot.
import assert from 'node:assert/strict';
import { encodeLive, decodeLive, toSnapshotRow } from '../src/lib/liveQuotes';
import { sessionShare } from '../src/lib/scans/checklist';

const rows = [
  { sym: 'AAPL', price: 350.53, open: 350.935, high: 351.72, low: 348.45, volume: 13125763, prevClose: 354, prevVolume: 50e6, vwap: 350.7475 },
  { sym: 'BRK.B', price: 480.1, open: 479, high: 481, low: 478.2, volume: 1000, prevClose: 478, prevVolume: 0, vwap: null },
];
const back = decodeLive(encodeLive(rows));
assert.deepEqual(back, rows);

const r = toSnapshotRow(back[0], Date.UTC(2026, 11, 1, 17, 0));
assert.equal(r.ticker, 'AAPL');
assert.deepEqual(r.day, { o: 350.935, h: 351.72, l: 348.45, c: 350.53, v: 13125763, vw: 350.7475 });
assert.deepEqual(r.prevDay, { c: 354, v: 50e6 });
assert.equal((r.lastTrade as { p: number }).p, 350.53);
assert.ok(Math.abs((r.todaysChangePerc as number) - (-0.98023)) < 0.001);
assert.equal((toSnapshotRow(back[1], 0).day as Record<string, unknown>).vw, undefined, 'no VWAP: left out, so scans fall back as before');

// sessionShare: lag 0 (live) reads the clock as is; the default stays the 15-minute delay.
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
assert.ok(sessionShare(today, 11 * 60, today, 0) > sessionShare(today, 11 * 60, today));
assert.equal(sessionShare(today, 11 * 60, today, 15), sessionShare(today, 11 * 60, today));
console.log('liveQuotes ok');
