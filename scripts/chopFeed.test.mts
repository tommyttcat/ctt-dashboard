/* Reversing rows and VWAP chop. Run: npx tsx scripts/chopFeed.test.mts */
import assert from 'node:assert/strict';
import { chopDue, chopping, chopVersion, noteChop, askChop, subscribeChop } from '../src/lib/chart/chopFeed';
const now = Date.parse('2026-12-24T16:17:00Z'), M = 60_000, C = (crosses: number, holding: 'above' | 'below' | null = null) => ({ crosses, side: 1 as const, run: 1, holding });
let told = 0; subscribeChop(() => { told++; });
assert.equal(chopping('SOXL', now), false);                                   // not known: stays blue
noteChop('SOXL', C(8), now); assert.equal(chopping('SOXL', now), true);       // SOXL, 24 Dec 2026: 8 crosses
noteChop('USAR', C(3), now); assert.equal(chopping('USAR', now), false); noteChop('AMD', C(6, 'above'), now); assert.equal(chopping('AMD', now), false);
noteChop('SOXL', C(2), now - 9 * M); assert.equal(chopping('SOXL', now), true);   // an older count never replaces a newer one
assert.equal(chopping('SOXL', now + 24 * 60 * M), false);                      // nor carries to the next day
const v = chopVersion(); noteChop('SOXL', C(9), now + M); assert.equal(chopVersion(), v); noteChop('SOXL', C(9, 'above'), now + 2 * M); assert.equal(chopVersion(), v + 1); assert.equal(told, v + 1);
assert.deepEqual(chopDue(['SOXL', 'NEW'], now + 3 * M), ['NEW']); assert.equal(chopDue('ABCDEFGHIJ'.split(''), now).length, 3);
let calls = 0; (globalThis as unknown as { fetch: unknown }).fetch = async () => { calls++; return { ok: false }; };
await askChop(['X1', 'X2']); await askChop(['X1', 'X2']); assert.equal(calls, 2);   // refused or not: not again for 5 minutes
console.log('chopFeed ok');
