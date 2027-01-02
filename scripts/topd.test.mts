/* npx tsx scripts/topd.test.mts — TopD's numbers, the Desk's top catalyst and the planner's chop line. */
import assert from 'node:assert/strict';
import { TOPD, forward, sortTop, topRow, yearChange } from '../src/lib/topd';
import { topCatalyst } from '../src/lib/topCatalyst';
import { chopText } from '../src/lib/planResult';

assert.equal(TOPD.length, 20); assert.equal(new Set(TOPD.map(n => n.t)).size, 20);
const est = [['2026-12-31', 100, 1], ['2027-12-31', 150, 2], ['2028-12-31', 200, 3]].map(([date, revenueAvg, epsAvg]) => ({ date, revenueAvg, epsAvg }) as never);
const f = forward(est, '2027-01-01')!; assert.ok(Math.abs(f.rev - 150) < 0.3); assert.ok(Math.abs(f.growth! - 50) < 0.3);   // the year just begun
const mid = forward(est, '2027-07-02')!; assert.ok(Math.abs(mid.rev - 175) < 0.3, 'half of each year'); assert.equal(forward(est, '2028-06-01'), null, 'no forecast for the second year');
const bar = (date: string, close: number) => ({ date, close, high: close * 1.05, low: close }), bars = [bar('2025-12-31', 50), ...Array.from({ length: 20 }, (_, i) => bar(`2026-12-${String(i + 10)}`, 100))];
const d = { est, ev: 1500, evFcf: -3, beta: 0, bars }, r = topRow({ t: 'A' }, '2027-01-01', d);
assert.equal(r.adr, 5); assert.equal(r.evRev, 10); assert.equal(r.pe, 49.9); assert.ok(Math.abs(r.peg! - 0.5) < 0.01); assert.equal(r.evFcf, 'neg'); assert.equal(r.beta, null, 'zero means too new');
assert.equal(Math.round(yearChange(r.bases[0], 110)!), 120, 'the newest year runs to the live price'); assert.equal(r.bases.length, 1);
const next = topRow({ t: 'A' }, '2027-01-05', { ...d, bars: [...bars, bar('2027-01-04', 104)] });
assert.deepEqual(next.bases.map(b => b.year), [2027, 2026]); assert.equal(yearChange(next.bases[1], 999), 100, 'last year is closed'); assert.ok(Math.abs(yearChange(next.bases[0], 110)! - 10) < 1e-9);
assert.equal(yearChange(topRow({ t: 'N', ipo: 80 }, '2027-01-01', { ...d, bars: bars.slice(1) }).bases[0], 100), 25, 'a listing counts from its offer price');
assert.equal(topRow({ t: 'L' }, '2027-01-01', { ...d, est: est.map((e: object) => ({ ...e, epsAvg: -1 })) as never }).pe, 'neg');
const none = topRow({ t: 'X' }, '2027-01-01', { est: [], ev: null, evFcf: 0, beta: null, bars: [] }); assert.equal(none.price, null); assert.equal(none.evFcf, null);
assert.deepEqual(sortTop([3, 'neg', 1, null, 2] as never[], v => v, false), [3, 2, 1, 'neg', null]); assert.deepEqual(sortTop([3, 'neg', 1], v => v, true), [1, 3, 'neg']);

const it = (ticker: string, summary: string, tags: string[], mktCap: number | null, chg = 10) => ({ ticker, name: '', grade: 'A', summary, tags, source: 'gapper', chg, vol: 1, mktCap, url: null }) as never;
const day = { runAt: '2026-12-31T20:31:00Z', gappers: 1, earnings: 0, top: { ticker: 'COPR', text: 'A surprise 15% US tariff on refined copper imports lifted the whole complex, with FCX and HBM also sharply higher.' }, ranked: [
  it('COPR', '15% US tariff on refined copper imports lit the sector; shares up 166% on 614x usual volume', ['Macro'], 30e6, 166), it('TGB', 'Jumped with copper miners as a 15% tariff on refined copper imports takes effect', ['Macro'], 2.6e9),
  it('FCX', 'Up 13%', ['Macro'], 81e9), it('TONX', 'New plan under its existing repurchase program; on 24x usual volume', ['Transformation'], 105e6), it('GUNN', 'Up 31% in the copper tariff rally', ['Macro'], 131e6), it('RATE', 'Up 9% as US bond yields fell; on 2x usual volume', ['Macro'], 5e9)],
  passed: [it('WNW', 'No company announcement; copper tariff', ['No news'], 73e6)] };
const c = topCatalyst(day as never)!; assert.deepEqual(c.big.map(x => x.t), ['FCX', 'TGB']); assert.deepEqual(c.small.map(x => x.t), ['GUNN', 'COPR']);
assert.equal(topCatalyst(null), null); assert.equal(topCatalyst({ ...day, top: null } as never), null);
const beat = { ...day, top: { ticker: 'AAA', text: 'AAA beat and raised its full-year revenue guidance.' }, ranked: [it('AAA', 'Beat on revenue and raised guidance', ['Earnings'], 9e9), it('BBB', 'Beat on revenue and raised guidance', ['Earnings'], 9e9)], passed: [] };
assert.deepEqual(topCatalyst(beat as never)!.big.map(x => x.t), ['AAA'], 'two earnings beats are two stories');

const v = (crosses: number, x = {}) => ({ crosses, side: 1 as const, run: 1, holding: null, away: false, ...x });
assert.equal(chopText(v(4)).warn, true); assert.equal(chopText(v(3)).warn, false); assert.match(chopText(v(1)).text, /1 time today/); assert.match(chopText(v(5, { holding: 'above' })).text, /held above/); assert.match(chopText(v(5, { away: true })).text, /moved away/); assert.match(chopText(null).text, /could not be read/);
console.log('topd ok');
