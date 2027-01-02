/* lib/google/read.ts — turns Gmail and Calendar answers into a few plain fields. No network, no secrets (scripts/voice.test.mts). */
interface Part { mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: string }; parts?: Part[] }
export interface GmailMessage { id: string; snippet?: string; labelIds?: string[]; internalDate?: string; payload?: Part }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const clean = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, k: string) => ENT[k]).replace(/[\u200b-\u200f\u034f\ufeff\u00ad]/g, '');
const html = (s: string) => s.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ');
const head = (m: GmailMessage, n: string) => m.payload?.headers?.find(h => h.name.toLowerCase() === n)?.value ?? '';
const walk = (p: Part | undefined, type: string): string => (!p ? '' : !p.filename && p.mimeType === type && p.body?.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : (p.parts ?? []).map(x => walk(x, type)).find(Boolean) ?? '');
export const who = (from: string) => (/^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1] || from.replace(/[<>]/g, '')).trim().slice(0, 80);
const when = (ms: number, tz = 'America/Denver') => new Date(ms).toLocaleString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export const mailRow = (m: GmailMessage) => ({ id: m.id, from: who(head(m, 'from')), subject: head(m, 'subject').slice(0, 160), when: m.internalDate ? when(Number(m.internalDate)) : null, unread: !!m.labelIds?.includes('UNREAD'), start: clean(m.snippet ?? '').slice(0, 200) });
export function mailText(m: GmailMessage, max = 5000) {
  const t = clean(walk(m.payload, 'text/plain') || html(walk(m.payload, 'text/html')) || m.snippet || '').replace(/https?:\/\/\S+/g, '[link]').replace(/[ \t\r]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();
  const { start: _s, ...row } = mailRow(m); void _s;
  return { ...row, text: t.slice(0, max), cutShort: t.length > max };
}
export interface DriveFile { id: string; name?: string; mimeType?: string; modifiedTime?: string; size?: string; owners?: { displayName?: string }[] }
const OFFICE: [RegExp, string][] = [[/wordprocessingml/, 'Word'], [/spreadsheetml/, 'Excel'], [/presentationml/, 'PowerPoint'], [/\/pdf$/, 'PDF']];
const KIND: Record<string, string> = { document: 'Google Doc', spreadsheet: 'Google Sheet', presentation: 'Google Slides' };
export const fileRow = (f: DriveFile) => ({ id: f.id, name: (f.name ?? '').slice(0, 140), kind: KIND[f.mimeType?.split('google-apps.')[1] ?? ''] ?? OFFICE.find(([r]) => r.test(f.mimeType ?? ''))?.[1] ?? f.mimeType?.split('/').pop()?.slice(0, 30) ?? 'file', changed: f.modifiedTime ? when(Date.parse(f.modifiedTime)) : null, owner: f.owners?.[0]?.displayName?.slice(0, 60) ?? null });
/** How to get a file's words: what to export it as, 'media' as it is, or null when it has none we can read. */
export const readAs = (type = ''): string | null => (/google-apps\.(document|presentation)$/.test(type) ? 'text/plain' : /google-apps\.spreadsheet$/.test(type) ? 'text/csv' : /^text\/|\/(json|csv)$/.test(type) ? 'media' : null);
interface Ev { summary?: string; location?: string; status?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string } }
export const agenda = (j: { items?: Ev[]; timeZone?: string }) => (j.items ?? []).filter(e => e.status !== 'cancelled').map(e => ({
  what: (e.summary ?? 'Busy').slice(0, 120), when: e.start?.dateTime ? when(Date.parse(e.start.dateTime), j.timeZone) : `${e.start?.date ?? ''} all day`, until: e.end?.dateTime ? new Date(e.end.dateTime).toLocaleTimeString('en-US', { timeZone: j.timeZone, hour: 'numeric', minute: '2-digit' }) : null, where: e.location?.slice(0, 120) ?? null }));
/** Midnight today in a time zone, so "today" includes this morning. */
export function dayStart(now: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now).map(x => [x.type, Number(x.value)]));
  return now - (p.hour * 3600 + p.minute * 60 + p.second) * 1000 - (now % 1000);
}
