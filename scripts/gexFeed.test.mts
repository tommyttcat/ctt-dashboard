/* GEX lines feed in the browser: the saved copy shows first, then the fresh one. Run: npx tsx scripts/gexFeed.test.mts */
import assert from 'node:assert/strict';
const store = new Map<string, string>(), order: string[] = [], G = globalThis as unknown as Record<string, unknown>;
G.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
G.document = { hidden: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
G.window = globalThis;
const gex = (at: number, callWall: number) => ({ at, spot: 38, net: 1, flip: 37, callWall, putWall: 35, through: null });
store.set('ctt_gex_v1', JSON.stringify({ SOXL: gex(Date.now() - 5 * 60_000, 40), OLD: gex(Date.now() - 60 * 60_000, 40) }));
G.fetch = async (u: string) => { order.push(u.split('s=')[1]); await new Promise(r => setTimeout(r, 40)); return { ok: true, json: async () => gex(Date.now(), 41) }; };
const { subscribeGex } = await import('../src/lib/chart/gexFeed');
const seen: Record<string, (number | null | undefined)[]> = {};
const offs = ['QQQ', 'OLD', 'SOXL'].map(s => subscribeGex(s, g => { (seen[s] ??= []).push(g?.callWall); }));
assert.deepEqual(seen, { SOXL: [40] });                       // the saved copy at once; an hour-old one is not shown
await new Promise(r => setTimeout(r, 1000));
assert.deepEqual(order, ['QQQ', 'OLD', 'SOXL']);
assert.deepEqual(seen, { SOXL: [40, 41], QQQ: [41], OLD: [41] });
assert.equal(JSON.parse(store.get('ctt_gex_v1')!).SOXL.callWall, 41);
offs.forEach(f => f());
console.log('gexFeed ok');
process.exit(0);
