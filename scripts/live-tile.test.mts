import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer } from 'node:http2';
import { apnsJwt, pushTile } from '../src/lib/tile/apns';
import { cleanSyms, cleanTile, tilePayload, tilePhase, tileRows } from '../src/lib/tile/tile';
const et = (h: number, m = 0, d = 30) => Date.UTC(2026, 11, d, h + 5, m);
assert.deepEqual([et(6, 59), et(7), et(9, 30), et(15, 59), et(16), et(10, 0, 25), et(13, 0, 24)].map(tilePhase), [null, 'pre', 'rth', 'rth', 'after', null, 'after']);   // Christmas; the 1 pm close
assert.deepEqual(cleanSyms(['soxl', 'SOXL', 'BTCUSD', 'BRK.B', '<x>', 'A', 'B', 'C']), ['SOXL', 'BRK.B', 'A', 'B']);
assert.equal(cleanTile({ token: 'zz', syms: ['SOXL'] }, 1), null);
assert.equal(cleanTile({ token: 'ab'.repeat(40), syms: [] }, 1), null);
const q = [{ symbol: 'SOXL', price: 110, previousClose: 100 }, { symbol: 'SOXS', price: 0 }];
assert.deepEqual(tileRows(['SOXL', 'SOXS'], q, null, et(10)), [{ s: 'SOXL', p: 110, c: 10 }]);
assert.deepEqual(tileRows(['SOXL'], q, [{ symbol: 'SOXL', price: 121, timestamp: et(8) }], et(8, 5)), [{ s: 'SOXL', p: 121, c: 10 }]);
assert.deepEqual(tileRows(['SOXL'], q, [{ symbol: 'SOXL', price: 121, timestamp: et(18, 0, 29) }], et(8, 5)), [{ s: 'SOXL', p: 110, c: 0 }]);   // last night's trade is not today's
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const k = { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, keyId: 'KEY1234567', teamId: 'TEAM123456' };
const [h, c, s] = apnsJwt(k, 1000).split('.');
assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
// A stand-in for Apple's server: right headers and body in, and its error reason out.
let got: { h: Record<string, unknown>; b: string } | null = null, code = 200;
const srv = createServer();
srv.on('stream', (st, head) => { let b = ''; st.on('data', d => { b += d; }); st.on('end', () => { got = { h: head, b }; st.respond({ ':status': code }); st.end(code === 200 ? '' : JSON.stringify({ reason: 'Unregistered' })); }); });
await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`, state = { rows: [{ s: 'SOXL', p: 110, c: 10 }], at: 1000 };
assert.deepEqual(await pushTile(k, 'abcd', true, tilePayload(state, false), url), { status: 200, reason: '' });
assert.equal(got!.h[':path'], '/3/device/abcd'); assert.equal(got!.h['apns-push-type'], 'liveactivity');
assert.equal(got!.h['apns-topic'], 'com.confluencetradingtools.tapedeck.push-type.liveactivity');
assert.deepEqual(JSON.parse(got!.b).aps['content-state'], state); assert.equal(JSON.parse(got!.b).aps['stale-date'], 1300);
code = 410; assert.deepEqual(await pushTile(k, 'abcd', true, tilePayload(state, true), url), { status: 410, reason: 'Unregistered' });
srv.close();
assert.equal((await pushTile(k, 'abcd', true, {}, 'http://127.0.0.1:1')).status, 0);
console.log('live-tile ok');
