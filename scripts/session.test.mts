/* Sign-in length: admin 90 days, renewed on use; everyone else a flat 14. Fake KV, no network. */
process.env.KV_REST_API_URL = 'https://fake.invalid'; process.env.KV_REST_API_TOKEN = 'fake'; process.env.AUTH_SECRET = 'test-only';
const U = (email: string, isAdmin: boolean, active = true) => ({ id: email, email, name: 'T', tier: 'pro', source: 'admin', isAdmin, active, createdAt: '' });
let users = [U('admin@x.test', true), U('user@x.test', false)];
globalThis.fetch = (async () => new Response(JSON.stringify([{ result: JSON.stringify(users) }]), { headers: { 'content-type': 'application/json' } })) as typeof fetch;
const { default: assert } = await import('node:assert/strict');
const { NextRequest } = await import('next/server');
const { signToken, createSessionToken, verifySession, SESSION_COOKIE } = await import('../src/lib/auth');
const { middleware } = await import('../src/middleware');
const DAY = 864e5;
const tok = (email: string, isAdmin: boolean, days: number) => signToken({ email, name: 'T', tier: 'pro', isAdmin, exp: Date.now() + days * DAY });
const visit = async (path: string, token?: string) => {
  const r = await middleware(new NextRequest(`https://app.confluencetradingtools.com${path}`, token ? { headers: { cookie: `${SESSION_COOKIE}=${token}` } } : {}));
  const c = r.cookies.get(SESSION_COOKIE);
  const s = await verifySession(c?.value);
  return { to: r.headers.get('location'), days: s ? Math.round((s.exp - Date.now()) / DAY) : null, age: c?.maxAge, http: c?.httpOnly, secure: c?.secure };
};
const days = async (admin: boolean) => Math.round(((await verifySession(await createSessionToken({ email: 'a', name: 'a', tier: 'pro', isAdmin: admin })))!.exp - Date.now()) / DAY);
assert.equal(await days(true), 90); assert.equal(await days(false), 14);
for (const p of ['/tapedeck', '/tapedeck/phone', '/dashboard']) {
  assert.deepEqual(await visit(p, await tok('admin@x.test', true, 5)), { to: null, days: 90, age: 90 * 86400, http: true, secure: true }, p);
}
assert.equal((await visit('/tapedeck', await tok('admin@x.test', true, 89.5))).days, null, 'once a day at most');
assert.equal((await visit('/dashboard', await tok('user@x.test', false, 5))).days, null, 'others are not renewed');
assert.match((await visit('/tapedeck', await tok('user@x.test', false, 5))).to!, /\/login/);
assert.match((await visit('/tapedeck', await tok('admin@x.test', true, -1))).to!, /\/login/, 'expired stays out');
assert.match((await visit('/tapedeck')).to!, /\/login/);
users = [U('admin@x.test', true, false)];
const off = await visit('/tapedeck', await tok('admin@x.test', true, 5));
assert.match(off.to!, /\/login/); assert.equal(off.days, null, 'a switched-off account is not renewed');
console.log('session: all pass');
