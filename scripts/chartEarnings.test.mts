// scripts/chartEarnings.test.mts — the chart's E markers: report time and quarter from SEC filings, and the bar they sit on.
import assert from 'node:assert/strict';
import { barFor, mergeReports, readFilings, resultOf, session, surprise } from '../src/lib/chart/earnings';

// SNOW, as the two feeds gave it on 2 Dec 2026.
const f = readFilings({
  form: ['8-K', '8-K', '10-Q', '8-K', '10-Q'], items: ['2.02,9.01', '5.02', '', '2.02,9.01', ''],
  acceptanceDateTime: ['2026-12-02T21:06:39.000Z', '2026-12-02T12:00:00.000Z', '2026-09-04T20:06:23.000Z', '2026-09-02T20:08:29.000Z', '2026-05-29T20:04:43.000Z'],
  reportDate: ['2026-12-02', '2026-12-02', '2026-07-31', '2026-09-02', '2026-04-30'], filingDate: ['2026-12-02', '2026-12-02', '2026-09-04', '2026-09-02', '2026-05-29'],
});
const rows = [
  { date: '2027-02-24', epsActual: null, epsEstimated: 0.59, revenueActual: null, revenueEstimated: 1722186000 },
  { date: '2026-12-02', epsActual: 0.57, epsEstimated: 0.599, revenueActual: 1735375000, revenueEstimated: 1654941000 },
  { date: '2026-09-02', epsActual: 0.62, epsEstimated: 0.4468, revenueActual: 1546793000, revenueEstimated: 1483224000 },
];
const [next, now, prev] = mergeReports(rows, f);
assert.equal(now.period, '2026-10', 'quarter not filed yet: the last one + 3 months');
assert.equal(prev.period, '2026-07', 'its own 10-Q');
assert.equal(session(now.at), 'post'); assert.equal(now.at, Date.parse('2026-12-02T21:06:39Z'), 'the results 8-K, not the other one');
assert.equal(resultOf(now), 'miss'); assert.equal(resultOf(prev), 'beat'); assert.equal(resultOf(next), null);
assert.equal(surprise(now.eps, now.epsEst)!.pct!.toFixed(2), '-4.84'); assert.equal(surprise(now.rev, now.revEst)!.pct!.toFixed(2), '4.86');
assert.equal(mergeReports(rows, { results: [], periods: [] })[1].at, null, 'no filings: no time');
assert.equal(mergeReports([{ date: '2017-11-29', epsActual: null }], f).length, 0, 'an empty old row is not a report');

const t = (s: string) => ({ t: Date.parse(`${s}:00-05:00`) });
const bars = [t('2026-12-01T15:55'), t('2026-12-02T09:30'), t('2026-12-02T15:55'), t('2026-12-02T16:00'), t('2026-12-02T16:05'), t('2026-12-02T16:10')];
const dates = ['2026-12-01', '2026-12-02', '2026-12-02', '2026-12-02', '2026-12-02', '2026-12-02'];
assert.equal(barFor(now, bars, dates, 'intraday'), 4, 'the bar it came out in');
assert.equal(barFor({ ...now, at: null }, bars, dates, 'intraday'), 1, 'no time: first bar of the day');
assert.equal(barFor({ ...now, at: null, eps: null, rev: null }, bars, dates, 'intraday'), 5, 'not out: newest bar');
assert.equal(barFor(prev, bars, dates, 'intraday'), null); assert.equal(barFor(next, bars, dates, 'intraday'), null);
const D = ['2026-11-30', '2026-12-01', '2026-12-02'], db = D.map(d => t(`${d}T00:00`));
assert.equal(barFor(now, db, D, 'D'), 2); assert.equal(barFor({ ...next, date: '2026-12-07' }, db, D, 'D'), 5, 'weekdays past the last bar');
assert.equal(barFor(now, [t('2026-11-23T00:00'), t('2026-11-30T00:00')], ['2026-11-23', '2026-11-30'], 'W'), 1);
console.log('chart earnings: ok');
