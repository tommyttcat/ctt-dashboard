// scripts/closeBreak.test.mts — the 3:55 ET heads-up (lib/chart/closeBreak). npx tsx scripts/closeBreak.test.mts
import assert from 'node:assert/strict';
import { stepCloseBreak, freshState, closeBreakAdvice, type CloseBreakState } from '../src/lib/chart/closeBreak';

const et = (d: string, hms: string) => Date.parse(`${d}T${hms}-05:00`);   // December: EST
const run = (ticks: [string, number, number][]) => {
  let st: CloseBreakState = freshState(); const notes = [];
  for (const [s, p, ms] of ticks) { const r = stepCloseBreak(st, s, p, ms); st = r.st; if (r.note) notes.push(r.note); }
  return notes;
};

// 15 Dec 2026 (Webull 1-min): SOXL 15:55 bar 31.51 -> 30.92, SOXS 52.09 -> 53.12.
let n = run([['SOXL', 31.51, et('2026-12-15', '15:54:58')], ['SOXS', 52.09, et('2026-12-15', '15:54:58')],
  ['SOXS', 53.12, et('2026-12-15', '15:56:01')], ['SOXL', 30.92, et('2026-12-15', '15:56:01')], ['SOXL', 30.5, et('2026-12-15', '15:56:05')]]);
assert.equal(n.length, 1); assert.equal(n[0].s, 'SOXL'); assert.ok(Math.abs(n[0].pct - -1.87) < 0.01);
assert.match(closeBreakAdvice(n[0]), /down.*SOXS/);

// 14 Dec 2026: SOXL 31.81 -> 31.12 (-2.2%).
n = run([['SOXL', 31.81, et('2026-12-14', '15:54:55')], ['SOXL', 31.12, et('2026-12-14', '15:56:03')]]);
assert.equal(n.length, 1); assert.ok(n[0].pct < -2);

// 11 Dec-like small minute (-0.3%): nothing, and nothing later that day.
n = run([['SOXL', 30.0, et('2026-12-11', '15:54:59')], ['SOXL', 29.91, et('2026-12-11', '15:56:00')], ['SOXL', 29.0, et('2026-12-11', '15:56:10')]]);
assert.equal(n.length, 0);

// Only SOXS on screen, up 1% -> SOXL down advice.
n = run([['SOXS', 50, et('2026-12-15', '15:54:50')], ['SOXS', 50.5, et('2026-12-15', '15:56:02')]]);
assert.equal(n.length, 1); assert.equal(n[0].s, 'SOXS'); assert.match(closeBreakAdvice(n[0]), /down.*SOXS/);

// Stale open (3:54:30) or late close (3:56:20): not that minute, nothing.
assert.equal(run([['SOXL', 31, et('2026-12-15', '15:54:30')], ['SOXL', 30, et('2026-12-15', '15:56:02')]]).length, 0);
assert.equal(run([['SOXL', 31, et('2026-12-15', '15:54:58')], ['SOXL', 30, et('2026-12-15', '15:56:20')]]).length, 0);
// Other tickers ignored; once a day; a new day starts fresh.
assert.equal(run([['QQQ', 500, et('2026-12-15', '15:54:58')], ['QQQ', 490, et('2026-12-15', '15:56:02')]]).length, 0);
n = run([['SOXL', 31, et('2026-12-14', '15:54:58')], ['SOXL', 30, et('2026-12-14', '15:56:02')], ['SOXL', 31, et('2026-12-15', '15:54:58')], ['SOXL', 32, et('2026-12-15', '15:56:02')]]);
assert.equal(n.length, 2); assert.match(closeBreakAdvice(n[1]), /up.*SOXL/);
// Summer (EDT): 3:55 ET is 19:55 UTC.
n = run([['SOXL', 31, Date.parse('2026-07-15T19:54:58Z')], ['SOXL', 30.6, Date.parse('2026-07-15T19:56:01Z')]]);
assert.equal(n.length, 1);
console.log('closeBreak: all pass');

// Chart marks from Webull's 1-minute bars, 14-15 Dec 2026.
import { readFileSync } from 'node:fs';
import { closeBreakMarks } from '../src/lib/chart/closeBreak';
const F = '/Users/thomas/.claude/projects/-Users-thomas-Documents-CTT/60181d52-fe50-4dee-a6ac-110222f81d29/tool-results/mcp-692266a4-1bf8-4c62-80cf-f468e318a0bb-get_stock_bars-1797368514715-3ycs1r.txt';
let raw: { result: { symbol: string; result: { time: string; open: string; close: string }[] }[] } | null = null;
try { raw = JSON.parse(readFileSync(F, 'utf8')); } catch { console.log('  (Webull sample not on this machine: skipped)'); }
if (raw) {
  for (const r of raw.result) {
    const bars = r.result.map(x => ({ t: Date.parse(x.time.replace('+0000', 'Z')), o: +x.open, c: +x.close })).sort((a, b) => a.t - b.t);
    const t0 = performance.now(), marks = closeBreakMarks(bars);
    console.log(`  ${r.symbol}: ${bars.length} bars in ${(performance.now() - t0).toFixed(1)} ms ->`, marks.map(m => `${new Date(m.t).toISOString().slice(0, 16)} ${m.pct.toFixed(2)}% follow ${m.follow?.toFixed(2)}%`).join(' | '));
    assert.ok(marks.some(m => new Date(m.t).toISOString().startsWith('2026-12-15T20:55')));
  }
}
console.log('closeBreak marks: pass');
