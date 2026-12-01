// scripts/street.test.mts — FMP analyst moves + press releases normalised for the News page and side panel.
import assert from 'node:assert/strict';
import { fromGrade, fromTarget, fromRelease, mergeStreet, nyIso } from '../src/lib/news/street';

const g = fromGrade({ symbol: 'take', publishedDate: '2026-12-01T17:10:20.000Z', newsURL: 'u1', newsTitle: 'Piper upgrades', newsPublisher: 'TheFly', newGrade: 'Overweight', previousGrade: 'Neutral', gradingCompany: 'Piper Sandler', action: 'upgrade' })!;
assert.equal(g.ticker, 'TAKE'); assert.equal(g.tag, 'upgrade'); assert.equal(g.detail, 'Piper Sandler: Neutral → Overweight');
const t = fromTarget({ symbol: 'OGS', publishedDate: '2026-12-01T14:27:00.000Z', newsURL: 'u2', newsTitle: 'Jefferies Upgrades ONE Gas Inc. (OGS) to Buy', priceTarget: 94, priceWhenPosted: 84.335, analystCompany: 'Jefferies', newsPublisher: 'StreetInsider' })!;
assert.equal(t.tag, 'upgrade'); assert.equal(t.detail, 'Jefferies PT $94 (then $84.33, +11%)');
assert.equal(fromRelease({ symbol: 'KGC', title: 'Kinross Gold Corporation Sued for Securities Law Violations - Contact the DJS Law Group', publishedDate: '2026-12-01 14:19:00' }), null, 'lawsuit spam dropped');
const pr = fromRelease({ symbol: 'BE', title: 'Bloom Energy Announces Third Quarter 2026 Results', publishedDate: '2026-11-25 10:12:00', publisher: 'Business Wire', url: 'u3' })!;
assert.equal(pr.tag, 'earnings');
assert.equal(nyIso('2026-12-01 14:19:00'), '2026-12-01T19:19:00.000Z', 'NY wall clock (EST) → UTC');
assert.equal(nyIso('2026-07-01 14:19:00'), '2026-07-01T18:19:00.000Z', 'NY wall clock (EDT) → UTC');
const m = mergeStreet([pr, g, t, g]);
assert.deepEqual(m.map(x => x.kind), ['grade', 'target', 'pr']);
console.log('street ok');
