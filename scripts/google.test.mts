/* scripts/google.test.mts — the owner's Google sign-in against a pretend Google and pretend storage: no network, no real KV. */
process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'shh'; process.env.KV_REST_API_URL = 'https://kv.test'; process.env.KV_REST_API_TOKEN = 'x';
import { done, eq, ok } from './testkit.mts';
const store = new Map<string, string>(), seen: string[] = []; let scope = '', expires = 3600, grants: string[] = [], dead = false;
globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
  const url = String(u instanceof Request ? u.url : u), J = (x: unknown, s = 200) => new Response(JSON.stringify(x), { status: s, headers: { 'Content-Type': 'application/json' } });
  if (url.startsWith('https://kv.test')) { const c = JSON.parse(String(init!.body)) as string[], one = (x: string[]) => { const k = x[1]; if (/^set$/i.test(x[0])) { store.set(k, typeof x[2] === 'string' ? x[2] : JSON.stringify(x[2])); return { result: 'OK' }; } if (/^del$/i.test(x[0])) { store.delete(k); return { result: 1 }; } return { result: store.get(k) ?? null }; }; return J(Array.isArray(c[0]) ? (c as unknown as string[][]).map(one) : one(c)); }
  seen.push(url);
  if (url.includes('/token')) { const b = new URLSearchParams(String(init!.body)); grants.push(b.get('grant_type')!); if (dead) return J({ error: 'invalid_grant' }, 400); return J({ access_token: `a${grants.length}`, refresh_token: b.get('grant_type') === 'authorization_code' ? 'REFRESH-1' : undefined, expires_in: expires, scope }); }
  if (url.includes('/profile')) return J({ emailAddress: 'owner@example.com' });
  if (/\/(un)?trash$/.test(url)) return url.includes('bad') ? J({}, 500) : J({ id: 'x' });
  if (url.includes('/drive/v3/files?')) return J({ files: [{ id: 'd1', name: 'Plan', mimeType: 'application/vnd.google-apps.document' }] });
  if (url.includes('/export')) return new Response('Hello\r\n\r\npassword: abc'); if (url.includes('/drive/v3/files/')) return J({ id: 'd1', name: 'Plan', mimeType: url.includes('pdf') ? 'application/pdf' : 'application/vnd.google-apps.document' });
  if (url.includes('/messages?')) return J({ messages: [{ id: 'm1' }], resultSizeEstimate: 1 });
  if (url.includes('/messages/')) return J({ id: 'm1', snippet: 'Hello', payload: { headers: [{ name: 'From', value: 'Pat <p@example.com>' }] } });
  return J({ items: [] });
}) as typeof fetch;
const g = await import('../src/lib/google/owner.ts');
eq('nothing yet', (await g.status()).email, null); eq('reading says connect', await g.mail('x').catch(e => e.message), 'not-connected');
const u = new URL(g.signInUrl('https://h/cb', 'st')); eq('Google\'s own page', u.host, 'accounts.google.com'); ok('asks for mail, calendar and files', u.searchParams.get('scope')!.split(' ').length === 3 && u.searchParams.get('state') === 'st');
scope = g.SCOPES[0]; eq('one box unticked', await g.finishSignIn('c', 'r').catch(e => e.message), 'scopes'); eq('and nothing is kept', store.size, 0);
scope = g.SCOPES.join(' '); expires = 30; await g.finishSignIn('c', 'r'); eq('connected', (await g.status()).email, 'owner@example.com'); ok('the sign-in is not readable in storage', store.size === 1 && !JSON.stringify([...store]).includes('REFRESH'));
grants = []; expires = 3600; eq('reads mail', (await g.mail('from:pat')).emails[0].from, 'Pat'); ok('a stale pass was renewed first', grants[0] === 'refresh_token'); const n = grants.length; await g.calendar(1); eq('then reused', grants.length, n);
const again = await import(`../src/lib/google/owner.ts?fresh=${1}`) as typeof g; eq('a new server reads it back', (await again.message('m1')).text, 'Hello');
eq('to the Trash, saying what failed', JSON.stringify(await g.bin(['m1', 'bad1'])), '{"moved":["m1"],"failed":1}'); ok('and back', (await g.bin(['m1'], true)).moved.length === 1 && seen.at(-1)!.endsWith('/untrash'));
await g.files("pat's"); ok('a quote in a search is safe', new URL(seen.at(-1)!).searchParams.get('q')!.includes("'pat\\'s'")); eq('a file\'s words', (await g.file('d1') as { text: string }).text, 'Hello\npassword: [hidden]'); ok('a PDF says so', (await g.file('pdf1') as unknown as { pdf: boolean; parts: number }).pdf === true);
{ const k = [...store.keys()][0], was = store.get(k)!; store.set(k, was.replace(/,?\\?"full\\?":true/, '')); const old = await import(`../src/lib/google/owner.ts?fresh=${9}`) as typeof g; ok('an older sign-in still reads', (await old.mail('x')).emails.length === 1); eq('but must connect again to delete', await old.bin(['m1']).catch(e => e.message), 'more'); eq('or read files', await old.files('x').catch(e => e.message), 'more'); store.set(k, was); }
dead = true; const third = await import(`../src/lib/google/owner.ts?fresh=${2}`) as typeof g; eq('withdrawn at Google: connect again', await third.mail('x').catch(e => e.message), 'reconnect'); dead = false;
await g.disconnect(); eq('disconnect forgets it', store.size, 0); ok('and cancels it at Google', seen.some(s => s.includes('/revoke'))); ok('only Google is asked', seen.every(s => /^https:\/\/([a-z0-9]+\.)*(googleapis|google)\.com\//.test(s)));
done('google');
