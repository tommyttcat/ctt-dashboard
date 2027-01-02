/* lib/voice/memory.ts — what Baxtor remembers, and the owner's routines (owner, 2 Jan 2027: "can it remember what we talked about? I want to create routines").
 *
 * Kept in this browser only: no server, no database. It reaches Google only when a question makes Baxtor look it up (skills `recall` / `run_routine`), so
 * anything about the account or a password is refused here, and talk that mentions one is not written down. */

export interface Note { id: string; text: string; at: number }
export interface Turn { at: number; you: string; said: string }
export interface Routine { name: string; lookups: string[]; steps: string; own?: boolean }   // own: made by the owner
export interface Memory { notes: Note[]; talk: Turn[]; routines: Routine[] }
export interface Store { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void }

const KEY = 'ctt_voice_memory_v1', DAY = 86_400_000;
export const KEEP = { notes: 40, talk: 60, days: 14, routines: 20 };
const PRIVATE = /\b(account (number|size|balance|value)|my account|balance|buying power|password|passcode|pin code|api key|social security|ssn|card number|routing number|net worth|my positions?|position size|i(?:'m| am)? (?:own|hold|holding|long|short)\b|(?:\d[\d,]*|hundred|thousand) shares|i (?:bought|sold)|p ?(?:&|and) ?l)\b/i;
export const isPrivate = (t: string) => PRIVATE.test(t);

/** Built in; saving one under the same name replaces it. */
export const BUILT_IN: Routine[] = [
  { name: 'morning briefing', lookups: ['index_prices', 'market_overview', 'sectors', 'top_catalysts', 'calendar', 'google_news', 'squawk_recall'], steps: 'Say how the indexes look before the open, then the main story, then anything major from the squawk, then one or two of the biggest general headlines and who reported them, then the strongest and weakest sector, then the two or three stocks moving most and why, then today\'s big events with their times, then the names on the Trading Desk with the main point against each.' },
  { name: 'midday check', lookups: ['index_prices', 'market_overview', 'market_health', 'sectors', 'large_orders', 'squawk_recall'], steps: 'Say how the indexes are doing, anything major the squawk said, how many stocks are rising against falling, which sectors lead and lag, whether the market stance is helping, where the big orders are buying and selling, and what events are left today.' },
  { name: 'closing recap', lookups: ['index_prices', 'market_health', 'sectors', 'top_catalysts', 'large_orders', 'calendar', 'squawk_recall'], steps: 'Say how the indexes finished, the biggest things the squawk said, which sectors led and lagged, what moved most and why, where the big orders went, and what is coming tomorrow.' },
];
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\b(my|the|routine)\b/g, '').replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n);

export function voiceMemory(store: () => Store | null, now = () => Date.now()) {
  const empty: Memory = { notes: [], talk: [], routines: [] }, subs = new Set<() => void>();
  let mem: Memory | null = null;
  const get = (): Memory => {
    if (mem) return mem;
    try { const m = JSON.parse(store()?.getItem(KEY) || '{}') as Partial<Memory>; mem = { notes: m.notes ?? [], talk: (m.talk ?? []).filter(t => now() - t.at < KEEP.days * DAY), routines: m.routines ?? [] }; } catch { mem = { ...empty }; }
    return mem;
  };
  const put = (m: Memory) => { mem = m; try { store()?.setItem(KEY, JSON.stringify(m)); } catch { /* storage off: kept until the page closes */ } subs.forEach(f => f()); };
  const all = () => [...get().routines, ...BUILT_IN.filter(b => !get().routines.some(r => key(r.name) === key(b.name)))];
  return {
    get, all, subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    remember: (text: string) => {
      const t = clip(text, 240);
      if (!t) throw new Error('There was nothing to remember');
      if (isPrivate(t)) throw new Error('That sounds like account or private details, which are never kept');
      const m = get();
      if (m.notes.length >= KEEP.notes) throw new Error(`The memory holds ${KEEP.notes} notes and is full. Ask the user which to forget`);
      if (!m.notes.some(n => key(n.text) === key(t))) put({ ...m, notes: [...m.notes, { id: `${now()}-${m.notes.length}`, text: t, at: now() }] });
      return t;
    },
    /** Notes sharing the words given; never everything by accident. */
    forget: (about: string) => {
      const words = key(about).split(' ').filter(w => w.length > 2), m = get(), hit = words.length ? m.notes.filter(n => words.every(w => key(n.text).includes(w))) : [];
      if (hit.length) put({ ...m, notes: m.notes.filter(n => !hit.includes(n)) });
      return hit.map(n => n.text);
    },
    dropNote: (id: string) => { const m = get(); put({ ...m, notes: m.notes.filter(n => n.id !== id) }); },
    clearTalk: () => put({ ...get(), talk: [] }),
    heard: (you: string, answer: string) => {
      const y = clip(you, 300), j = clip(answer, 400);
      if (!y || !j || isPrivate(y) || isPrivate(j)) return;
      const m = get(); put({ ...m, talk: [...m.talk, { at: now(), you: y, said: j }].slice(-KEEP.talk) });
    },
    find: (name: string) => { const k = key(name), l = all(); return l.find(r => key(r.name) === k) ?? (k ? l.find(r => key(r.name).includes(k) || k.includes(key(r.name))) : undefined) ?? null; },
    saveRoutine: (name: string, lookups: string[], steps: string) => {
      const n = clip(name, 40).toLowerCase(), s = clip(steps, 600), m = get();
      if (!key(n) || !s) throw new Error('A routine needs a name and what to do');
      if (isPrivate(s)) throw new Error('A routine cannot use account or private details');
      const rest = m.routines.filter(r => key(r.name) !== key(n));
      if (rest.length >= KEEP.routines) throw new Error('There are already 20 routines. Remove one first');
      const r: Routine = { name: n, lookups, steps: s, own: true };
      put({ ...m, routines: [...rest, r] });
      return r;
    },
    dropRoutine: (name: string) => { const m = get(), left = m.routines.filter(r => key(r.name) !== key(name)); const had = left.length < m.routines.length; if (had) put({ ...m, routines: left }); return had; },
  };
}
export type VoiceMemory = ReturnType<typeof voiceMemory>;
export const browserMemory = voiceMemory(() => (typeof window === 'undefined' ? null : window.localStorage));
