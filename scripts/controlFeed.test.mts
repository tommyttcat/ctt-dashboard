/* Who's in control, the shared browser feed. Run: npx tsx scripts/controlFeed.test.mts */
import assert from 'node:assert/strict';
import { recent } from '../src/lib/chart/control';
const store = new Map<string, string>(), order: string[] = [], G = globalThis as unknown as Record<string, unknown>;
G.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
G.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
G.window = globalThis;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(Date.now()).replace(/-/g, '');
const R = (at: number, i: number, o: number) => ({ at, date: today, in: i, out: o, bigIn: 0, bigOut: 0 });
store.set('ctt_control_v1', JSON.stringify({ SOXL: [R(Date.now() - 50 * 60_000, 1e6, 1e6), R(Date.now() - 10 * 60_000, 5e6, 5e6)] }));
G.fetch = async (u: string) => { const s = u.split('s=')[1]; order.push(s); return s === 'BAD' ? { ok: false } : { ok: true, json: async () => R(Date.now(), 8e6, 6e6) }; };
const { subscribeControl } = await import('../src/lib/chart/controlFeed');
const last: Record<string, { n: number; failed: boolean; today: boolean; pct: number | null }> = {};
const on = (s: string, first = false) => subscribeControl(s, x => { const r = recent(x.list); last[s] = { n: x.list.length, failed: x.failed, today: x.today, pct: r && Math.round(r.share * 100) }; }, first);
const offs = ['SOXL', 'SOXS', 'BAD', 'QQQ', 'MP'].map(s => on(s));
assert.deepEqual(last.SOXL, { n: 1, failed: false, today: true, pct: null });   // kept across a reload; the 50-minute-old read is not
offs.push(on('SOXS', false), on('CRML', true));                                  // two charts of one ticker, and the tab's own ticker
await new Promise(r => setTimeout(r, 700));
assert.deepEqual([...order].sort(), ['BAD', 'CRML', 'SOXL', 'SOXS']);            // one ask a ticker, four at most, the tab's always in
assert.deepEqual(last.SOXL, { n: 2, failed: false, today: true, pct: 75 });      // 10 minutes ready at once: 3M bought, 1M sold
assert.equal(last.BAD.failed, true);
assert.equal(JSON.parse(store.get('ctt_control_v1')!).SOXL.length, 2);
// The price takes a word away at once, and never puts one up between reads.
{ const { controlPrice } = await import('../src/lib/chart/controlFeed'), px = (vwap: 1 | -1, fast: number, plus: number) => ({ at: Date.now() + plus, move: 1 as const, vwap, pct: 0.3, fast });
  let w: string | undefined, no: string[] = []; offs.push(subscribeControl('SOXL', x => { w = x.verdict?.side; no = x.verdict?.no ?? []; }));
  assert.equal(w, undefined); controlPrice('SOXL', px(1, 0, 0)); 
  const open = w; assert.equal(open, 'buyers');
  controlPrice('SOXL', px(-1, -0.4, 1)); assert.equal(w, 'even'); assert.deepEqual(no, ['price is falling', 'below VWAP']);
  controlPrice('SOXL', px(1, 0.2, 2)); assert.equal(w, 'even'); }
offs.forEach(f => f());
console.log('controlFeed ok');
process.exit(0);
