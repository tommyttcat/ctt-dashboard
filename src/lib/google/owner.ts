/* lib/google/owner.ts — the owner's Gmail, Calendar and Drive for Baxtor (owner, 2 Jan 2027: "I want it to see my gmail etc", then "delete emails if I ask
 * it to"). Server only. Google has no narrower permission for the Trash than gmail.modify, which could also send; nothing here sends, labels or deletes
 * for good: it reads, and moves mail to the Trash and back. Calendar and Drive are read only. The owner signs in on Google's own page; the refresh token is kept in KV (google_owner_v1), encrypted
 * with GOOGLE_CLIENT_SECRET, and never reaches the browser. Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (a "Web application" client whose redirect is
 * /api/admin/google/callback). What is read goes on to the voice assistant on Google's free tier, which may keep it; the owner was told and agreed.
 *
 * Cost: one KV read per cold function instance. Owner only, flat in subscribers. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { kv } from '@vercel/kv';
import { hideSecrets } from '@/lib/voice/redact';
import { officeKind, officeText } from './office';
import { agenda, dayStart, fileRow, mailRow, mailText, readAs, type DriveFile, type GmailMessage } from './read';

const KEY = 'google_owner_v1';
export const SCOPES = ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/drive.readonly'];
const id = () => (process.env.GOOGLE_CLIENT_ID || '').trim(), secret = () => (process.env.GOOGLE_CLIENT_SECRET || '').trim();
export const configured = () => !!id() && !!secret();
interface Stored { box: string; email: string; full?: boolean }   // full: signed in since deleting and Drive were added
let mem: { refresh: string; email: string; full: boolean; access?: string; exp?: number } | null = null;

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
  mem = { refresh: t.refresh, email: p.emailAddress ?? '', full: true, access: t.access, exp: t.exp };
  await kv.set(KEY, { box: seal(t.refresh), email: mem.email, full: true } satisfies Stored);
}
async function load() {
  if (mem) return mem;
  const s = await kv.get<Stored>(KEY), refresh = s?.box ? unseal(s.box) : null;
  return (mem = refresh ? { refresh, email: s!.email, full: s!.full === true } : null);
}
export async function status() { const m = configured() ? await load() : null; return { configured: configured(), email: m?.email ?? null, full: m?.full ?? false }; }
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
async function call<T>(url: string, bearer?: string, method = 'GET'): Promise<T> {
  const r = await fetch(url, { method, cache: 'no-store', signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${bearer ?? await access()}` } });
  if (!r.ok) throw new Error(r.status === 401 ? 'reconnect' : `google ${r.status}`);
  return (await r.json()) as T;
}
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
export const MAX_MAIL = 20;
async function needFull() { const m = await load(); if (!m?.full) throw new Error(m ? 'more' : 'not-connected'); }
const heads = async (ids: string[]) => (await Promise.all(ids.map(i => call<GmailMessage>(`${GMAIL}/${i}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)))).map(mailRow);
/** Who sent these and what about, to read back before they go. */
export async function peek(ids: string[]) { await needFull(); return { emails: (await heads(ids)).map(({ id, from, subject, when }) => ({ id, from, subject, when })) }; }
/** To Gmail's Trash, or back out of it. Gmail empties the Trash after 30 days; nothing here deletes for good. */
export async function bin(ids: string[], back = false) {
  await needFull();
  const key = await access(), r = await Promise.allSettled(ids.map(i => call(`${GMAIL}/${i}/${back ? 'untrash' : 'trash'}`, key, 'POST'))), moved = ids.filter((_, i) => r[i].status === 'fulfilled');
  if (!moved.length) throw (r[0] as PromiseRejectedResult).reason;
  return { moved, failed: ids.length - moved.length };
}
export async function mail(q: string) {
  const l = await call<{ messages?: { id: string }[]; resultSizeEstimate?: number }>(`${GMAIL}?${new URLSearchParams({ q, maxResults: String(MAX_MAIL) })}`);
  const rows = await heads((l.messages ?? []).map(m => m.id));
  return { emails: rows.map(r => (rows.length > 8 ? { ...r, start: r.start.slice(0, 60) } : r)), more: (l.resultSizeEstimate ?? 0) > rows.length };
}
export const message = async (mid: string) => mailText(await call<GmailMessage>(`${GMAIL}/${mid}?format=full`));
export async function calendar(days: number) {
  const now = Date.now(), tz = 'America/Denver', from = dayStart(now, tz);
  return { events: agenda(await call(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(from + days * 86_400_000).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '20' })}`)) };
}

const DRIVE = 'https://www.googleapis.com/drive/v3/files', MAX_FILE = 2_000_000, off = (e: unknown) => { throw new Error((e as Error).message === 'google 403' ? 'drive-off' : (e as Error).message); };
/** Files by words in their name or text, or the latest opened ones. */
export async function files(q: string) {
  await needFull();
  const t = q.replace(/[\\']/g, '\\$&'), j = await call<{ files?: DriveFile[] }>(`${DRIVE}?${new URLSearchParams({ q: `trashed = false and mimeType != 'application/vnd.google-apps.folder'${q ? ` and (name contains '${t}' or fullText contains '${t}')` : ''}`, pageSize: '12', fields: 'files(id,name,mimeType,modifiedTime,size,owners(displayName))', ...(q ? {} : { orderBy: 'viewedByMeTime desc' }) })}`).catch(off);
  return { files: (j.files ?? []).map(fileRow) };
}
const PART = 3_000_000, MAX_PDF = 15_000_000, MAX_OFFICE = 10_000_000, auth = async () => ({ Authorization: `Bearer ${await access()}` });
/** The words in one file. A PDF comes back as { pdf: true, parts }: the Mac reads those itself, from the pieces `pdf` gives. */
export async function file(fid: string, max = 6000) {
  await needFull();
  const f = await call<DriveFile>(`${DRIVE}/${fid}?fields=id,name,mimeType,modifiedTime,size`).catch(off), as = readAs(f.mimeType), office = officeKind(f.mimeType), size = Number(f.size ?? 0), big = { ...fileRow(f), problem: 'That file is too big to read' };
  if (f.mimeType === 'application/pdf') return size > MAX_PDF ? big : { ...fileRow(f), pdf: true, parts: Math.max(1, Math.ceil(size / PART)) };
  if (!as && !office) return { ...fileRow(f), problem: 'Only documents, spreadsheets, slides, PDFs and plain text can be read, not this kind' };
  if (size > (office ? MAX_OFFICE : MAX_FILE)) return big;
  const r = await fetch(office || as === 'media' ? `${DRIVE}/${fid}?alt=media` : `${DRIVE}/${fid}/export?mimeType=${encodeURIComponent(as!)}`, { cache: 'no-store', signal: AbortSignal.timeout(12_000), headers: await auth() });
  if (!r.ok) throw new Error(`google ${r.status}`);
  let raw: string;
  if (office) { try { raw = officeText(Buffer.from(await r.arrayBuffer()), office); } catch { return { ...fileRow(f), problem: 'That file could not be opened. It may be locked with a password' }; } } else raw = await r.text();
  const t = hideSecrets(raw.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim());
  return { ...fileRow(f), text: t.slice(0, max), cutShort: t.length > max };
}
/** One piece of a PDF, small enough for an answer from Vercel. */
export async function pdf(fid: string, part: number) {
  await needFull();
  const r = await fetch(`${DRIVE}/${fid}?alt=media`, { cache: 'no-store', signal: AbortSignal.timeout(15_000), headers: { ...(await auth()), Range: `bytes=${part * PART}-${(part + 1) * PART - 1}` } });
  if (!r.ok) throw new Error(`google ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  return { data: (r.status === 206 ? b : b.subarray(part * PART, (part + 1) * PART)).toString('base64') };   // 3,000,000 divides by 3, so the pieces join cleanly
}
