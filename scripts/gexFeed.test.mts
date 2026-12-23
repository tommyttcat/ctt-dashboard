/* Options feed in the browser: saved copy first, viewed ticker first, "new" across a reload. Run: npx tsx scripts/gexFeed.test.mts */
import assert from 'node:assert/strict';
const store = new Map<string, string>(), order: string[] = [], G = globalThis as unknown as Record<string, unknown>;
G.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
G.document = { hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
G.window = globalThis;
const row = (vol: number) => ({ id: 'A', exp: '2026-12-24', strike: 38, call: true, vol, oi: 10, usd: vol * 100, now: null });
const gex = (at: number, vol: number) => ({ at, spot: 38, net: 1, flip: 37, callWall: 40, putWall: 35, through: null, flow: { rows: [row(vol)], calls: 1, puts: 1, prevAt: null } });
store.set('ctt_gex_v1', JSON.stringify({ SOXL: gex(Date.now() - 5 * 60_000, 1000), OLD: gex(Date.now() - 60 * 60_000, 1000) }));
G.fetch = async (u: string) => { order.push(u.split('s=')[1]); await new Promise(r => setTimeout(r, 60)); return { ok: true, json: async () => gex(Date.now(), 4000) }; };
const { subscribeGex } = await import('../src/lib/chart/gexFeed');
const seen: Record<string, (number | null | undefined)[]> = {};
const on = (s: string, first = false) => subscribeGex(s, g => { (seen[s] ??= []).push(g?.flow?.rows[0].now ?? (g ? -1 : null)); }, first);
const offs = [on('QQQ'), on('OLD'), on('SOXS'), on('SOXL')];
assert.deepEqual(seen, { SOXL: [-1] });                       // the saved copy at once; an hour-old one is not shown
await new Promise(r => setTimeout(r, 720));
offs.push(on('CRML', true));                                  // opened on the Options tab while others wait
await new Promise(r => setTimeout(r, 700));
assert.equal(order.length, 5);
assert.deepEqual(seen.SOXL, [-1, 300_000]);                   // 3,000 contracts since the copy saved before the reload
offs.forEach(f => f());
order.length = 0;
const more = [on('AA'), on('BB'), on('CC'), on('DD')];
const now = on('DD', true);                                   // same ticker, now the one being looked at
await new Promise(r => setTimeout(r, 1200));
assert.equal(order[0], 'DD');
more.forEach(f => f()); now();
console.log('gexFeed ok');
process.exit(0);
