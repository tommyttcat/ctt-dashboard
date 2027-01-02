/* lib/spotify/owner.ts — plays Spotify on the speaker or group the owner names (owner, 2 Jan 2027: "can we have him route the audio to speaker groups?").
 * Server only. The owner signs in on Spotify's own page; the refresh token is kept in KV (spotify_owner_v1), encrypted with SPOTIFY_CLIENT_SECRET, and never
 * reaches the browser. Two permissions only: see the devices, and play, pause, skip and set the volume. Spec: open-api-schema-personal.yaml.
 * Spotify's terms bar passing its content to an AI model, so nothing about the music itself is ever returned from here: only device names.
 *
 * Cost: one KV read per cold function instance, one write at sign-in (and when Spotify swaps the token). Owner only, flat in subscribers; no timers. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { kv } from '@vercel/kv';
import { pickSpeaker, readDevices, refusal, type DjAsk, type Speaker } from '@/lib/voice/music';

const KEY = 'spotify_owner_v1', API = 'https://api.spotify.com/v1';
export const SCOPES = ['user-read-playback-state', 'user-modify-playback-state'];
const id = () => (process.env.SPOTIFY_CLIENT_ID || '').trim(), secret = () => (process.env.SPOTIFY_CLIENT_SECRET || '').trim();
export const configured = () => !!id() && !!secret();
let mem: { refresh: string; access?: string; exp?: number } | null = null, held: { why: string; until: number } | null = null;

/** Why it could not be done, and the names to offer. */
export class DjError extends Error { constructor(why: string, public names?: string[]) { super(why); } }

const lockKey = () => createHash('sha256').update(`ctt-spotify:${secret()}`).digest();
function seal(t: string): string { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', lockKey(), iv), b = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); }
function unseal(s: string): string | null { try { const b = Buffer.from(s, 'base64'), d = createDecipheriv('aes-256-gcm', lockKey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch { return null; } }

export const signInUrl = (redirect: string, state: string) => `https://accounts.spotify.com/authorize?${new URLSearchParams({ client_id: id(), response_type: 'code', redirect_uri: redirect, scope: SCOPES.join(' '), state })}`;
async function token(body: Record<string, string>) {
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000), headers: { Authorization: `Basic ${Buffer.from(`${id()}:${secret()}`).toString('base64')}` }, body: new URLSearchParams(body) });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
  if (!r.ok || !j.access_token) throw new DjError(j.error === 'invalid_grant' ? 'reconnect' : 'down');
  return { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000, scope: j.scope ?? '' };
}
export async function finishSignIn(code: string, redirect: string): Promise<void> {
  const t = await token({ grant_type: 'authorization_code', code, redirect_uri: redirect });
  if (!t.refresh || !SCOPES.every(s => t.scope.split(' ').includes(s))) throw new DjError('scopes');
  mem = { refresh: t.refresh, access: t.access, exp: t.exp };
  await kv.set(KEY, { box: seal(t.refresh) });
}
async function load() {
  if (mem) return mem;
  const s = await kv.get<{ box?: string }>(KEY), refresh = s?.box ? unseal(s.box) : null;
  return (mem = refresh ? { refresh } : null);
}
export async function status() { return { configured: configured(), connected: configured() ? !!(await load()) : false }; }
/** Forgets the sign-in here. Spotify has no way to cancel it from outside: the owner can also remove Baxtor under Apps in their Spotify account. */
export async function disconnect(): Promise<void> { mem = null; await kv.del(KEY); }

async function access(fresh = false): Promise<string> {
  const m = await load();
  if (!m) throw new DjError('not-connected');
  if (!fresh && m.access && m.exp && m.exp > Date.now() + 60_000) return m.access;
  try {
    const t = await token({ grant_type: 'refresh_token', refresh_token: m.refresh }); m.access = t.access; m.exp = t.exp;
    if (t.refresh && t.refresh !== m.refresh) { m.refresh = t.refresh; await kv.set(KEY, { box: seal(t.refresh) }); }
    return t.access;
  } catch (e) { mem = null; throw e; }
}
async function call(path: string, method = 'GET', body?: object): Promise<unknown> {
  if (held && held.until > Date.now()) throw new DjError(held.why);
  const go = async (t: string) => fetch(`${API}${path}`, { method, cache: 'no-store', signal: AbortSignal.timeout(8000), headers: { Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  let r = await go(await access());
  if (r.status === 401) r = await go(await access(true));   // once, as Spotify asks
  const j = (await r.json().catch(() => null)) as { error?: { reason?: string } } | null;
  if (r.ok) return j;
  if (r.status === 401) throw new DjError('reconnect');
  if (r.status === 404) throw new DjError('no-device');
  if (r.status === 403) throw new DjError(j?.error?.reason === 'PREMIUM_REQUIRED' ? 'premium' : 'cant');
  const x = refusal(r.status, j, r.headers.get('retry-after')); if (x.wait) held = { why: x.why, until: Date.now() + x.wait };
  throw new DjError(x.why);
}
export const speakers = async (): Promise<Speaker[]> => readDevices(await call('/me/player/devices'));

/** One thing done on one speaker: the one named, else wherever music is already playing. */
export async function dj(a: DjAsk): Promise<{ on: string | null }> {
  const all = a.on || a.move === 'play' || a.move === 'move' ? await speakers() : [], names = all.map(s => s.name);
  let to: Speaker | null = null;
  if (a.on) { const p = pickSpeaker(all, a.on); if (!p.one) throw new DjError(p.why, p.names); to = p.one; }
  else if (a.move === 'move') throw new DjError('where', names);
  else if (a.move === 'play' && !all.some(s => s.active)) throw new DjError('no-device', names);
  const at = to ? `?device_id=${encodeURIComponent(to.id)}` : '';
  if (a.move === 'move' || (a.move === 'play' && to && !a.uri)) await call('/me/player', 'PUT', { device_ids: [to!.id], play: true });
  else if (a.move === 'play') await call(`/me/player/play${at}`, 'PUT', a.uri ? (a.uri.startsWith('spotify:track:') ? { uris: [a.uri] } : { context_uri: a.uri }) : undefined);
  else if (a.move === 'pause') await call(`/me/player/pause${at}`, 'PUT');
  else if (a.move === 'volume') await call(`/me/player/volume?volume_percent=${a.level}${at.replace('?', '&')}`, 'PUT');
  else await call(`/me/player/${a.move}${at}`, 'POST');
  return { on: to?.name ?? all.find(s => s.active)?.name ?? null };
}
