/* One order-book feed per ticker, shared, at most four, selected chart first. Run: npx tsx scripts/bookFeed.test.mts */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.parse('2026-12-22T17:00:00Z') });   // noon ET, a Tuesday
const made: FakeES[] = [];
class FakeES { readyState = 1; onmessage: ((e: { data: string }) => void) | null = null; onerror: (() => void) | null = null; url: string;
  constructor(u: string) { this.url = u; made.push(this); } on: Record<string, (e: { data: string }) => void> = {}; addEventListener(k: string, f: (e: { data: string }) => void) { this.on[k] = f; } close() { this.readyState = 2; } }
const doc = { hidden: false, addEventListener() {}, removeEventListener() {} };
Object.assign(globalThis, { EventSource: FakeES, document: doc });
const { subscribeBook, MAX } = await import('../src/lib/chart/bookFeed');
const pass = (ms: number) => { for (let t = 0; t < ms; t += 500) mock.timers.tick(500); };   // in steps: one big tick shows every callback the end time
const live = () => made.filter(e => e.readyState !== 2).map(e => e.url.split('=')[1]).sort().join();
const no = () => false, yes = () => true;

let a = 0, b = 0, sel = 'SOXL';
const u1 = subscribeBook('SOXL', x => { if (x) a++; }, () => sel === 'SOXL'), u2 = subscribeBook('SOXS', x => { if (x) b++; }, () => sel === 'SOXS');
assert.equal(live(), 'SOXL,SOXS');                                   // both charts, at once
sel = 'SOXS'; pass(5000); sel = 'SOXL'; pass(5000);
assert.equal(made.length, 2);                                        // clicking between them reopens nothing
const u3 = subscribeBook('SOXL', x => { if (x) a++; }, no);
made[0].onmessage!({ data: '{"b":[],"a":[]}' });
assert.deepEqual([made.length, a, b], [2, 2, 0]);                    // same ticker twice: one feed, both told
u1(); u3(); pass(1000);
const u4 = subscribeBook('SOXL', () => {}, yes); pass(5000);
assert.equal(made.length, 2);                                        // a redraw reuses the feed
const more = ['QQQ', 'SPY', 'IWM'].map(s => subscribeBook(s, () => {}, no)); pass(3000);
assert.equal(live().split(',').length, MAX); assert.ok(!live().includes('IWM'));
const u5 = subscribeBook('IWM', () => {}, yes); u4();
pass(1000); assert.ok(live().includes('IWM')); assert.equal(live().split(',').length, MAX);   // the selected one always has its feed
u5(); more.forEach(f => f()); pass(5000); assert.equal(live(), 'SOXS');
const n = made.length, s = made.find(e => e.readyState !== 2)!; s.readyState = 2; s.onerror!();
pass(55_000); assert.equal(made.length, n); pass(10_000); assert.equal(made.length, n + 1);   // refused: a minute
doc.hidden = true; pass(1000); assert.equal(live(), '');
doc.hidden = false; pass(1000); assert.equal(live(), 'SOXS');
const refuse = (why: string) => made.find(e => e.readyState !== 2)!.on.refused({ data: why }), m = made.length;
refuse('busy'); pass(14_000); assert.equal(live(), ''); pass(2000); assert.equal(live(), 'SOXS');        // too many streams: 15 seconds
refuse('none'); pass(300_000); assert.deepEqual([made.length, live()], [m + 1, '']);                       // not in the plan: not again
u2(); pass(5000); assert.equal(live(), '');

// A connection that brings only part of the book is opened again: twice at most, then the ticker rests (22 Dec 2026).
const lv = (k: number) => Array.from({ length: k }, (_, i) => [10 + i / 100, 500]), bookOf = (k: number) => ({ data: JSON.stringify({ b: lv(k), a: lv(k) }) });
const cur = (t: string) => made.filter(e => e.url.endsWith(`=${t}`)).at(-1)!, opened = (t: string) => made.filter(e => e.url.endsWith(`=${t}`)).length;
const run = (t: string, k: number, ms: number) => { for (let i = 0; i < ms; i += 1000) { cur(t).onmessage!(bookOf(k)); pass(1000); } };
let got = 0;
const d1 = subscribeBook('AAA', x => { if (x) got++; }, yes);
run('AAA', 7, 9000); assert.equal(opened('AAA'), 1);                 // not judged before it has settled
run('AAA', 7, 5000); assert.equal(opened('AAA'), 2);                 // shallow: again, in place of the old one
assert.equal(live(), 'AAA'); const g0 = got; run('AAA', 22, 60_000); assert.ok(got > g0);
assert.equal(opened('AAA'), 2);                                      // deep: left alone
(cur('AAA') as unknown as { onopen: () => void }).onopen(); run('AAA', 7, 14_000); assert.equal(opened('AAA'), 3);   // the browser's own reconnect came back shallow: judged afresh, tries started over
run('AAA', 7, 14_000); assert.equal(opened('AAA'), 4); run('AAA', 7, 300_000); assert.equal(opened('AAA'), 4);        // two tries, then it stops
(cur('AAA') as unknown as { onopen: () => void }).onopen(); run('AAA', 7, 60_000); assert.equal(opened('AAA'), 4);    // still resting on the next connection
run('AAA', 7, 15 * 60_000); (cur('AAA') as unknown as { onopen: () => void }).onopen(); run('AAA', 7, 14_000); assert.equal(opened('AAA'), 5);   // rested
const seenOpen = opened('AAA'); cur('AAA').on.refused({ data: 'busy' }); pass(16_000); assert.equal(opened('AAA'), seenOpen + 1);
run('AAA', 7, 60_000); assert.equal(opened('AAA'), seenOpen + 1);    // TradeStation said too many streams: no tries on top
d1(); pass(5000); assert.equal(live(), '');
console.log('bookFeed ok');
