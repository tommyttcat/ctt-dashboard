// A server holding an old TradeStation sign-in must not write it back over a newer one. Run: npx tsx scripts/tsSignIn.test.mts
import assert from 'node:assert/strict';
Object.assign(process.env, { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 'x', TS_CLIENT_ID: 'id', TS_CLIENT_SECRET: 'secret' });
const store = new Map<string, any>(), used: string[] = [], tokens: string[] = [];
globalThis.fetch = (async (input: any, init: any) => {
  const u = new URL(String(input?.url ?? input)), J = (x: unknown) => new Response(JSON.stringify(x), { headers: { 'content-type': 'application/json' } });
  if (u.host === 'kv.test') {
    const run = ([cmd, k, v]: any[]) => { if (/^get$/i.test(cmd)) { const x = store.get(k); return x == null ? null : Buffer.from(x).toString('base64'); } store.set(k, typeof v === 'string' ? v : JSON.stringify(v)); return Buffer.from('OK').toString('base64'); };
    const b = JSON.parse(init.body); return J(Array.isArray(b[0]) ? b.map((c: any) => ({ result: run(c) })) : { result: run(b) });
  }
  if (u.host === 'signin.tradestation.com') { const r = new URLSearchParams(String(init.body)).get('refresh_token')!; tokens.push(r); return J({ access_token: `a-${r}`, expires_in: 1200 }); }
  used.push(init.headers.Authorization); return J({ Quotes: [{ Last: '1' }] });
}) as typeof fetch;
const ts = await import('../src/lib/broker/tradestation');
const now = Date.now;
store.set('ts_auth_v1', JSON.stringify({ refresh: 'old' }));
await ts.quote('SOXL'); assert.deepEqual(tokens, ['old']);
store.set('ts_auth_v1', JSON.stringify({ refresh: 'new' }));          // signed in again elsewhere
Date.now = () => now() + 25 * 60_000;                                // the old 20-minute token runs out here
await ts.quote('SOXL');
assert.deepEqual(tokens, ['old', 'new']); assert.equal(used.at(-1), 'Bearer a-new');
assert.equal(JSON.parse(store.get('ts_auth_v1')).refresh, 'new');
assert.ok(new URL(ts.authorizeUrl(ts.TS_REDIRECT, 's')).searchParams.get('scope')!.endsWith(' Trade Matrix'));
assert.ok(new URL(ts.authorizeUrl(ts.TS_REDIRECT, 's', true)).searchParams.get('scope')!.endsWith(' Trade Matrix OptionSpreads'));
console.log('tsSignIn ok');
