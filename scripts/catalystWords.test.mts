import assert from 'node:assert/strict';
import { cleanPayload } from '../src/lib/catalysts';
const one = (summary: string) => cleanPayload({ ranked: [{ ticker: 'BB', name: 'BlackBerry', grade: 'B', summary, tags: ['Macro'], source: 'gapper', chg: 8.8, vol: 1e7 }] })?.ranked[0]?.summary;
assert.equal(one('No company news; cyber stocks bid'), 'No company announcement; cyber stocks bid');
assert.equal(one('No company-specific news; up with peers'), 'No company announcement; up with peers');
assert.equal(one('Wins a contract; no company news since'), 'Wins a contract; no company news since');
console.log('catalyst words ok');
