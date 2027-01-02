/* lib/google/owner.ts — the owner's Gmail and Calendar for Baxtor (owner, 2 Jan 2027: "I want it to see my gmail etc"). Server only. READ ONLY: the two scopes
 * below cannot send, change or delete anything. The owner signs in on Google's own page; the refresh token is kept in KV (google_owner_v1), encrypted
 * with GOOGLE_CLIENT_SECRET, and never reaches the browser. Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (a "Web application" client whose redirect is
 * /api/admin/google/callback). What is read goes on to the voice assistant on Google's free tier, which may keep it; the owner was told and agreed.
 *
 * Cost: one KV read per cold function instance. Owner only, flat in subscribers. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { kv } from '@vercel/kv';
import { agenda, dayStart, mailRow, mailText, type GmailMessage } from './read';

const KEY = 'google_owner_v1';
export const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/calendar.readonly'];
const id = () => (process.env.GOOGLE_CLIENT_ID || '').trim(), secret = () => (process.env.GOOGLE_CLIENT_SECRET || '').trim();
export const configured = () => !!id() && !!secret();
interface Stored { box: string; email: string }
let mem: { refresh: string; email: string; access?: string; exp?: number } | null = null;

const lockKey = () => createHash('sha256').update(`ctt-google:${secret()}`).digest();
function seal(t: string): string { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', lockKey(), iv), b = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); }
function unseal(s: string): string | null { try { const b = Buffer.from(s, 'base64'), d = createDecipheriv('aes-256-gcm', lockKey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch { return null; } }

export const signInUrl = (redirect: string, state: string) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: id(), redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state })}`;
async function token(body: Record<string, string>) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10_000), body: new URLSearchParams({ client_id: id(), client_secret: secret(), ...body }) });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
  if (!r.ok || !j.access_token) throw new Error(j.error === 'invalid_grant' ? 'reconnect' : `google ${j.error ?? r.status}`);
  return { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000, scope: j.scope ?? '' };
}
export async function finishSignIn(code: string, redirect: string): Promise<void> {
  const t = await token({ grant_type: 'authorization_code', code, redirect_uri: redirect });
  if (!t.refresh || !SCOPES.every(s => t.scope.split(' ').includes(s))) throw new Error('scopes');   // a box was left unticked on Google's page
  const p = await call<{ emailAddress?: string }>('https://gmail.googleapis.com/gmail/v1/users/me/profile', t.access);
  mem = { refresh: t.refresh, email: p.emailAddress ?? '', access: t.access, exp: t.exp };
  await kv.set(KEY, { box: seal(t.refresh), email: mem.email } satisfies Stored);
}
async function load() {
  if (mem) return mem;
  const s = await kv.get<Stored>(KEY), refresh = s?.box ? unseal(s.box) : null;
  return (mem = refresh ? { refresh, email: s!.email } : null);
}
export const status = async () => ({ configured: configured(), email: configured() ? (await load())?.email ?? null : null });
/** Forgets the sign-in here and cancels it at Google. */
export async function disconnect(): Promise<void> {
  const m = await load(); mem = null; await kv.del(KEY);
  if (m) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: m.refresh }), signal: AbortSignal.timeout(8000) }).catch(() => undefined);
}
async function access(): Promise<string> {
  const m = await load();
  if (!m) throw new Error('not-connected');
  if (m.access && m.exp && m.exp > Date.now() + 60_000) return m.access;
  try { const t = await token({ grant_type: 'refresh_token', refresh_token: m.refresh }); m.access = t.access; m.exp = t.exp; return t.access; }
  catch (e) { mem = null; throw e; }   // signed in again elsewhere: the next try reads the new one
}
async function call<T>(url: string, bearer?: string): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${bearer ?? await access()}` } });
  if (!r.ok) throw new Error(r.status === 401 ? 'reconnect' : `google ${r.status}`);
  return (await r.json()) as T;
}
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
export async function mail(q: string) {
  const l = await call<{ messages?: { id: string }[]; resultSizeEstimate?: number }>(`${GMAIL}?${new URLSearchParams({ q, maxResults: '8' })}`);
  const rows = await Promise.all((l.messages ?? []).map(m => call<GmailMessage>(`${GMAIL}/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)));
  return { emails: rows.map(mailRow), more: (l.resultSizeEstimate ?? 0) > rows.length };
}
export const message = async (mid: string) => mailText(await call<GmailMessage>(`${GMAIL}/${mid}?format=full`));
export async function calendar(days: number) {
  const now = Date.now(), tz = 'America/Denver', from = dayStart(now, tz);
  return { events: agenda(await call(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(from + days * 86_400_000).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '20' })}`)) };
}
