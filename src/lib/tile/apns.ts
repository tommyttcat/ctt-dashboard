/* lib/tile/apns.ts — sends one Live Activity update to the owner's iPhone through Apple's push service (server only; 30 Dec 2026).
 * Apple only accepts HTTP/2, which fetch does not speak, so this uses node:http2. No package. Signed with the owner's Apple push key,
 * kept in Vercel: APNS_KEY (the .p8 file's text), APNS_KEY_ID, APNS_TEAM_ID. Nothing here logs the key or the phone's token. */
import { createPrivateKey, sign } from 'node:crypto';
import { connect } from 'node:http2';

export const BUNDLE_ID = 'com.confluencetradingtools.tapedeck';
export interface ApnsKey { key: string; keyId: string; teamId: string }
export function apnsKey(): ApnsKey | null {
  const key = (process.env.APNS_KEY || '').replace(/\\n/g, '\n').trim(), keyId = (process.env.APNS_KEY_ID || '').trim(), teamId = (process.env.APNS_TEAM_ID || '').trim();
  return key && keyId && teamId ? { key, keyId, teamId } : null;
}

const b64 = (x: string | Buffer) => Buffer.from(x).toString('base64url');
export function apnsJwt(k: ApnsKey, nowSec: number): string {
  const body = `${b64(JSON.stringify({ alg: 'ES256', kid: k.keyId }))}.${b64(JSON.stringify({ iss: k.teamId, iat: nowSec }))}`;
  return `${body}.${b64(sign('sha256', Buffer.from(body), { key: createPrivateKey(k.key), dsaEncoding: 'ieee-p1363' }))}`;
}
// Apple wants one token reused for 20 to 60 minutes, not a new one per push.
let held: { jwt: string; at: number; keyId: string } | null = null;
function token(k: ApnsKey): string {
  const now = Math.floor(Date.now() / 1000);
  if (!held || held.keyId !== k.keyId || now - held.at > 40 * 60) held = { jwt: apnsJwt(k, now), at: now, keyId: k.keyId };
  return held.jwt;
}

export interface PushResult { status: number; reason: string }
/** `sandbox`: the app was put on the phone straight from Xcode; TestFlight and App Store builds use the main host. */
export function pushTile(k: ApnsKey, device: string, sandbox: boolean, payload: object, host = sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com'): Promise<PushResult> {
  return new Promise(resolve => {
    const c = connect(host);
    let done = false;
    const end = (r: PushResult) => { if (done) return; done = true; clearTimeout(timer); c.close(); resolve(r); };
    const timer = setTimeout(() => { end({ status: 0, reason: 'timeout' }); c.destroy(); }, 8_000);
    c.on('error', e => end({ status: 0, reason: (e as Error).message }));
    const req = c.request({
      ':method': 'POST', ':path': `/3/device/${device}`, authorization: `bearer ${token(k)}`,
      // 5 = low priority: Apple does not count it against its hourly limit on tile updates.
      'apns-push-type': 'liveactivity', 'apns-topic': `${BUNDLE_ID}.push-type.liveactivity`, 'apns-priority': '5', 'apns-expiration': '0',
    });
    let status = 0, body = '';
    req.setEncoding('utf8');
    req.on('response', h => { status = Number(h[':status']) || 0; });
    req.on('data', d => { body += d; });
    req.on('error', e => end({ status: 0, reason: (e as Error).message }));
    req.on('end', () => { let reason = ''; try { reason = body ? String(JSON.parse(body).reason ?? '') : ''; } catch { reason = 'unreadable answer'; } end({ status, reason }); });
    req.end(JSON.stringify(payload));
  });
}
