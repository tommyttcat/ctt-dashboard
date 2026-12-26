/* scripts/platLog.test.mts — scoring the Plan a Trade verdicts. Made-up bars only. */
import { eq, near, ok, done } from './testkit.mts';
import { dedupe, reading, recKey, scoreSwing, tally, walk, type Leg, type PlatRec } from '../src/lib/platLog.ts';

const L: Leg = { c: 'Pass', long: true, e: 100, st: 95, tg: 110, on: '2026-12-28', until: '2027-01-11', pT: 40, pS: 45 }, S: Leg = { ...L, long: false, st: 105, tg: 90 };
const b = (o: number, h: number, l: number, c: number) => ({ o, h, l, c });
eq('target', walk(L, 100, [b(100, 104, 99, 103), b(103, 111, 102, 108)])!.x, 'target'); near('target pays to the target', walk(L, 100, [b(100, 111, 99, 108)])!.p, 10);
eq('both in one bar is the stop', walk(L, 100, [b(100, 111, 94, 108)])!.x, 'stop');
near('a gap through the stop sells at the open', walk(L, 100, [b(90, 92, 88, 91)])!.p, -10);
near('neither: the last close', walk(L, 100, [b(100, 104, 99, 102)])!.p, 2);
near('short target', walk(S, 100, [b(100, 101, 89, 92)])!.p, 10); near('short gap through the stop', walk(S, 100, [b(108, 109, 107, 108)])!.p, -8); near('short to the close', walk(S, 100, [b(100, 101, 97, 98)])!.p, 2);
eq('no bars', walk(L, 100, []), null);
eq('split voids', scoreSwing(L, true, [b(100, 101, 99, 100)], [b(100, 111, 99, 100)], true)!.x, 'void');
eq('pressed in the last minutes: starts the next day', scoreSwing(L, true, [], [b(100, 111, 99, 100)], false)!.x, 'target');
eq('a stop on the press day counts', scoreSwing(L, true, [b(100, 101, 94, 96)], [b(100, 111, 99, 100)], false)!.x, 'stop');
near('shut: in at the next open', scoreSwing(L, false, [], [b(102, 103, 101, 102), b(102, 104, 101, 103.02)], false)!.p, 1);
eq('shut: opened past the stop', scoreSwing(L, false, [], [b(94, 96, 93, 95)], false)!.x, 'void');
const rec = (s: string, live: boolean, d?: Partial<Leg>): PlatRec => ({ s, at: 1, live, bar: 10, end: 78, ...(d ? { day: { ...L, ...d } } : {}) });
eq('a live press replaces a shut one', dedupe({ [recKey('d', 'A', false)]: rec('A', false), [recKey('d', 'A', true)]: rec('A', true), [recKey('d', 'B', false)]: rec('B', false) }).map(r => r.s + r.live).join(), 'Atrue,Bfalse');
const many = (c: Leg['c'], n: number, p: number) => Array.from({ length: n }, () => rec('X', true, { c, x: p > 0 ? 'target' : 'stop', p }));
const t = tally([...many('Worth a look', 20, 2), ...many('Mixed', 15, -1), ...many('Pass', 20, -1), rec('Y', true, {}), rec('Z', true, { x: 'void', p: 0 })], 'day');
eq('finished', t.done, 55); eq('waiting', t.waiting, 1); eq('void', t.voids, 1); eq('target share', t.rows[0].target, 100); near('average', t.rows[2].avg, -1);
ok('enough: compares', /beats Pass by 3\.00%/.test(reading(t))); ok('few: says so', /Too few/.test(reading(tally(many('Pass', 60, 1), 'day'))));
done('platLog');
