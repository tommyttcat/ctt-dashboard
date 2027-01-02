/* lib/voice/due.ts — Baxtor says a reminder when it comes due (owner, 2 Jan 2027). Only in the Mac app, so one place says it; the Mac's own pop-up still shows.
 *
 * Every 30 seconds the app reads the Mac's open reminders: nothing leaves the Mac until one is due, then its words go to Google to be spoken. No site call to look.
 * It does not use lib/poll, which rests in a hidden window. One with only a date comes back as midnight and stays silent. */
export interface Row { what: string; due: number | null }
export const DUE = { every: 30_000, rest: 5 * 60_000, late: 10 * 60_000, hold: 3000, cap: 40 };
const ON = 'baxtor_due_v1', AT = 'baxtor_due_at_v1';
export const dueOn = () => { try { return localStorage.getItem(ON) !== '0'; } catch { return true; } };
const subs = new Set<() => void>();
export const setDue = (on: boolean) => { try { localStorage.setItem(ON, on ? '1' : '0'); } catch { /* storage off */ } subs.forEach(f => f()); };
export const onDue = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const timed = (at: number) => { const d = new Date(at); return d.getHours() + d.getMinutes() > 0; };
export const readRows = (v: unknown): Row[] => (Array.isArray(v) ? v : []).flatMap(r => (r && typeof r.what === 'string' && r.what.trim() ? [{ what: r.what.replace(/\s+/g, ' ').trim().slice(0, 160), due: typeof r.due === 'number' ? r.due : null }] : []));
/** Came due after `since` and by now, no more than 10 minutes ago. */
export const dueNow = (l: Row[], since: number, now: number) => l.filter(r => r.due != null && timed(r.due) && r.due > since && r.due <= now && now - r.due <= DUE.late);
export const dueWords = (l: Row[]) => `${l.length > 1 ? 'Reminders' : 'Reminder'}: ${l.map(r => r.what.replace(/[.!?]+$/, '')).join('. And ')}.`;
/** The app hands over the 40 earliest. Forty overdue ones would hide the next: true then. */
export const crowded = (l: Row[], now: number) => l.length >= DUE.cap && l.every(r => r.due != null && r.due < now);
export function watchDue(d: { ask: () => Promise<Row[]>; say: (t: string) => void; free: () => boolean; warn: (t: string) => void; box?: Pick<Storage, 'getItem' | 'setItem'>; clock?: () => number; wait?: (f: () => void, ms: number) => () => void }): () => void {
  const clock = d.clock ?? Date.now, wait = d.wait ?? ((f, ms) => { const t = setTimeout(f, ms); return () => clearTimeout(t); });
  let alive = true, warned = false, off = () => undefined as void, offSay = () => undefined as void, queue: Row[] = [];
  let since = Math.min(Number(d.box?.getItem(AT)) || clock(), clock());
  const tell = () => { offSay(); queue = queue.filter(r => clock() - r.due! <= DUE.late); if (!alive || !queue.length) return; if (!d.free()) { offSay = wait(tell, DUE.hold); return; } const t = dueWords(queue); queue = []; d.say(t); };
  const look = async () => {
    if (!alive) return;
    let next = DUE.every;
    try {
      const all = await d.ask(), now = clock(); if (!alive) return;
      const got = dueNow(all, since, now); since = now; d.box?.setItem(AT, String(now));
      if (crowded(all, now) && !warned) { warned = true; d.warn('You have 40 or more overdue reminders, so I can’t see the next ones coming. Tick some off and I’ll say new ones aloud.'); }
      if (got.length) { queue.push(...got); tell(); }
    } catch { next = DUE.rest; }
    off = wait(() => void look(), next);
  };
  off = wait(() => void look(), 8000);
  return () => { alive = false; off(); offSay(); };
}
