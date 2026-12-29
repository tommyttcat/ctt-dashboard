/* npx tsx scripts/desk-live.test.mts — the Desk before the open, its alerts, its score and the SOXL / SOXS box. */
import assert from 'node:assert/strict';
import { buildPre, preShort, type PreRow } from '../src/lib/deskPre';
import { buildDesk, sampleDesk } from '../src/lib/desk';
import { picksOf, slotAt, intradayMove, swingMove, recapOf, recKey, verdictOf, type PickRec } from '../src/lib/deskLog';
import { emptyWatch, onList, onPrice } from '../src/lib/chart/deskWatch';
import { soxRead, unpackBars } from '../src/lib/chart/soxRead';
import { fixtureDaily, fixtureIntraday } from '../src/lib/chart/fixture';

// premarket
const row = (t: string, x: Partial<PreRow> = {}): PreRow => ({ t, price: 33, prev: 30, vol: 2e6, avg: 20e6, fund: false, headline: `${t} wins a large order`, causal: true, url: 'https://x.y', rs: 90, adr: 6, ...x });
const cat = (runAt: string) => ({ runAt, ranked: [{ ticker: 'QUIET', name: 'Quiet Co', grade: 'A', summary: 'Beat and raised', tags: ['Earnings'], url: 'https://x.y' }], passed: [] }) as never;
const p = buildPre([row('GOOD'), row('NONEWS', { causal: false }), row('SLOW', { vol: 2e5 }), row('SMALL', { price: 6, prev: 5, avg: 1e6, vol: 2e5 }), row('FUND', { fund: true }), row('DEAL', { price: 60, headline: 'DEAL to be acquired for $61.00 per share in cash' }), row('AD', { headline: 'AD Investors Have Opportunity to Join AD Fraud Investigation' })], null, '2026-12-29');
assert.deepEqual(p.day.map(i => i.t), ['GOOD']); assert.deepEqual(p.day[0].breaks, { at: 30, what: 'yesterday’s close, which wipes out the gap' });
const why = (t: string) => p.pass.find(x => x.t === t)?.reason ?? '';
assert.match(why('DEAL'), /deal price/); assert.match(why('NONEWS'), /no news/); assert.equal(p.pass.some(x => x.t === 'FUND'), false);
assert.equal(buildPre([row('QUIET', { causal: false, headline: '' })], cat('2026-12-29T13:00:00Z'), '2026-12-29').day[0].why, 'Beat and raised');
assert.equal(buildPre([row('QUIET', { causal: false, headline: '' })], cat('2026-12-28T13:00:00Z'), '2026-12-29').day.length, 0, 'yesterday’s read is not today’s reason');
assert.equal(buildPre(['A1', 'B1', 'C1', 'D1'].map(t => row(t)), null, '2026-12-29').day.length, 3);
assert.deepEqual(preShort([{ symbol: 'OK', price: 10, changeRatio: 0.05, volume: 1e5 }, { symbol: 'ABCDW', price: 10, changeRatio: 0.5, volume: 1e6 }, { symbol: 'LOW', price: 2, changeRatio: 0.5, volume: 1e6 }]).map(r => r.symbol), ['OK']);
const scans = [{ src: 'sip', label: 'x', tierOf: () => null, rows: [{ ticker: 'OLD', price: 100, changePct: 9, rvolPace: 5, avgDollarVol: 2e8, headline: 'OLD wins an order', newsCausal: true }] }];
assert.equal(buildDesk({ scans, catalysts: null, exposure: null, asOf: null, swingOnly: true }).day.length, 0, 'yesterday’s movers are not premarket picks');

// the 8% limit
const sw = (adr: number) => buildDesk({ catalysts: null, exposure: null, asOf: null, scans: [{ src: 'swing', label: 'x', tierOf: () => null, rows: [{ ticker: 'W', price: 100, changePct: 0.5, rsRating: 95, avgDollarVol: 5e8, ema21: 97, ema50: 90, ema21Rising: true, distToEma21: 3, adrPct: adr }] }] });
assert.equal(sw(7.9).swing.length, 1); assert.equal(sw(8).swing.length, 0); assert.match(sw(8).pass[0].reason, /Too wild/);

// score
assert.equal(slotAt(565), 'pre'); assert.equal(slotAt(574), 'pre'); assert.equal(slotAt(564), null); assert.equal(slotAt(505), null, 'the wrong UTC hour'); assert.equal(slotAt(950, 780), null, 'half day'); assert.equal(slotAt(996), 'score');
const D = sampleDesk(Date.now()), all: Record<string, PickRec> = {};
for (const r of picksOf(D, 'swing', '2026-12-28', 1, '2027-01-12', all)) all[recKey(r)] = r;
assert.ok(Object.keys(all).length > 0); assert.equal(picksOf(D, 'swing', '2026-12-29', 1, '2027-01-13', all).length, 0, 'a running swing is not logged twice');
const bars = Array.from({ length: 78 }, (_, i) => ({ t: i * 300, o: 100 + i, c: 101 + i }));
assert.equal(intradayMove(bars, 301), 100 * Math.round((178 / 102 - 1) * 1e4) / 1e4); assert.equal(intradayMove(bars, 78 * 300), null);
const dl = [{ d: '2026-12-28', o: 90, c: 95 }, { d: '2026-12-29', o: 100, c: 101 }, { d: '2026-12-30', o: 102, c: 110 }];
assert.equal(swingMove(dl, '2026-12-28', '2026-12-30'), 10); assert.equal(swingMove(dl, '2026-12-28', '2026-12-31'), null, 'its last bar must be in');
const rc = recapOf({ a: { t: 'A', k: 'day', on: '2026-12-29', at: 1, p: 1, until: '2026-12-29', r: 2 }, b: { t: 'B', k: 'day', on: '2026-12-29', at: 1, p: 1, until: '2026-12-29' } }, '2026-12-29');
assert.equal(rc.rows.length, 1); assert.deepEqual(rc.totals[1], { k: 'day', n: 1, up: 1, avg: 2, open: 1 }); assert.match(verdictOf(rc.totals[1]), /1 of 50/);

// alerts
const idea = { ...D.day[0], hi: 101, breaks: { at: 94, what: 'the day’s low' } }, list = { day: [idea], swing: [] };
let w = onList(emptyWatch(''), list, 'd1'); assert.equal(w.events.length, 0, 'the first list is not news');
assert.equal(onPrice(w.state, idea.t, 101.05).events.length, 0, 'a touch'); 
let e = onPrice(w.state, idea.t, 101.5); assert.match(e.events[0].note, /Broke above \$101\.00/); assert.equal(onPrice(e.state, idea.t, 103).events.length, 0, 'once');
w = onList(e.state, { day: [{ ...idea, hi: 110, breaks: { at: 99, what: 'x' } }], swing: [] }, 'd1'); assert.equal(onPrice(w.state, idea.t, 98).events.length, 0, 'the level it had when it joined stands');
e = onPrice(w.state, idea.t, 93); assert.equal(e.events[0].good, false);
w = onList(e.state, { day: [idea, { ...idea, t: 'NEWB' }], swing: [] }, 'd1'); assert.match(w.events[0].note, /New on the Desk/);
w = onList(w.state, { day: [{ ...idea, why: 'Wins a second order', whyUrl: 'https://x.y' }], swing: [] }, 'd1'); assert.match(w.events[0].note, /^News: Wins a second/);
assert.equal(onList(w.state, list, 'd2').events.length, 0, 'a new day starts over');

// SOXL box
const s = soxRead('SOXL', fixtureIntraday('SOXL', 5), fixtureDaily('SOXL'))!;
assert.ok(s.price > 0); assert.ok(!s.above || s.above.at > s.price); assert.ok(!s.below || s.below.at < s.price); assert.equal(soxRead('SOXL', [], []), null);
// exactly what the bars route sends (29 Dec 2026: read as objects, it crashed TapeDeck)
const wire = JSON.parse(JSON.stringify(fixtureIntraday('SOXL', 5).map(b => [b.t, b.o, b.h, b.l, b.c, b.v])));
assert.deepEqual(soxRead('SOXL', unpackBars(wire), fixtureDaily('SOXL')), s); assert.deepEqual(unpackBars([[null, 1, 1, 1, 1, 1], { t: 1 }, null]), []); assert.deepEqual(unpackBars(undefined), []);
console.log('desk-live ok', JSON.stringify(s).slice(0, 260));
