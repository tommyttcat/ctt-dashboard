/* lib/voice/inbox.ts — Baxtor says when new email comes in (owner, 2 Jan 2027: "monitor my inbox and announce messages"). Only in the Mac app, so one place says it.
 *
 * Every 3 minutes, 7:00 to 22:00 on the Mac's clock: one call to api/admin/google, which asks Gmail for unread inbox mail since the last look, leaving out Promotions, Social and Forums. (Primary
 * alone misses mail that Gmail files under Updates or gives no tab.) It does
 * not use lib/poll, which rests in a hidden window: the app has to keep watching when its window is closed. Cost: at most 300 calls a day, no KV beyond one
 * read per cold function; one owner, so flat in subscribers. After two errors in a row it rests 30 minutes. What came in overnight is left for the morning briefing. */
export interface Mail { id: string; from: string; subject: string }
export const INBOX = { every: 3 * 60_000, rest: 30 * 60_000, from: 7, to: 22, back: 30 * 60_000, gap: 12_000 };
const ON = 'baxtor_inbox_v1', AT = 'baxtor_inbox_at_v1';
export const inboxOn = () => { try { return localStorage.getItem(ON) !== '0'; } catch { return true; } };
const subs = new Set<() => void>();
export const setInbox = (on: boolean) => { try { localStorage.setItem(ON, on ? '1' : '0'); } catch { /* storage off */ } subs.forEach(f => f()); };
export const onInbox = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** A one-time code is not for the whole room, or for Google. */
const calm = (t: string) => t.replace(/\s+/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/^((re|fwd?):\s*)+/i, '').replace(/\b(?=[A-Z0-9-]*\d)[A-Z0-9-]{4,10}\b/g, m => (/code|passcode|verif|pin\b|one.time|otp/i.test(t) ? 'a code' : m)).trim();
export const query = (since: number) => `in:inbox is:unread -category:promotions -category:social -category:forums after:${Math.floor(since / 1000)}`;
/** What to say: each one when there are up to three, else who they are from. null: nothing new. */
export function mailWords(l: Mail[]): string | null {
  if (!l.length) return null;
  const who = (m: Mail) => calm(m.from).slice(0, 50) || 'someone';
  if (l.length <= 3) return l.map((m, i) => `${i ? 'And' : 'New email'} from ${who(m)}. ${calm(m.subject).slice(0, 110) || 'No subject'}.`.replace(/([.!?])\.$/, '$1')).join(' ');
  const names = [...new Set(l.map(who))];
  return `${l.length} new emails, from ${names.slice(0, 4).join(', ')}${names.length > 4 ? ' and others' : ''}.`;
}
/** Watches until stopped. `say` is asked only when `free` says nothing else is being said; until then the words wait, 10 minutes at most. */
export function watchInbox(d: { ask: (q: string) => Promise<Mail[]>; say: (t: string) => void; free: () => boolean; box?: Pick<Storage, 'getItem' | 'setItem'>; clock?: () => number; wait?: (f: () => void, ms: number) => () => void }): () => void {
  const clock = d.clock ?? Date.now, wait = d.wait ?? ((f, ms) => { const t = setTimeout(f, ms); return () => clearTimeout(t); }), seen = new Set<string>();
  let alive = true, bad = 0, off = () => undefined as void, offSay = () => undefined as void, queue: Mail[] = [], queued = 0;
  const was = Number(d.box?.getItem(AT)) || 0; let since = Math.max(was, clock() - INBOX.back); if (!was) since = clock();
  const tell = () => { offSay(); if (!alive || !queue.length) return; if (clock() - queued > 600_000) { queue = []; return; } if (!d.free()) { offSay = wait(tell, 3000); return; } const t = mailWords(queue); queue = []; if (t) d.say(t); };
  const look = async () => {
    if (!alive) return;
    let next = INBOX.every; const h = new Date(clock()).getHours(), at = clock();
    if (h < INBOX.from || h >= INBOX.to) since = at;
    else try {
      const fresh = (await d.ask(query(since))).filter(m => !seen.has(m.id));
      if (!alive) return; bad = 0;
      for (const m of fresh) seen.add(m.id);
      since = at - 60_000;   // a minute over, as Gmail can list one late; `seen` keeps it from being said twice
      if (fresh.length) { if (!queue.length) queued = at; queue.push(...fresh); tell(); }
    } catch { if (++bad > 1) next = INBOX.rest; }
    d.box?.setItem(AT, String(since)); off = wait(() => void look(), next);
  };
  off = wait(() => void look(), 5000);
  return () => { alive = false; off(); offSay(); };
}
