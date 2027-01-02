/* lib/voice/squawkLog.ts — the Benzinga squawk written down as it plays, so Baxtor can look back (owner, 2 Jan 2027: "did anything major get announced").
 * The squawk is only sound. Chrome's speech reader writes it down ON THIS COMPUTER (never its online service), from the sound TapeDeck already plays, and the
 * lines stay in this browser for 3 days. They reach Google only when Baxtor is asked about them. Nothing is fetched. Words can be misheard. */
import { getPack, packState, recClass, wakeIsOn, type RecClass } from './wake';

export interface SquawkLine { at: number; text: string }
export const KEEP_DAYS = 3, MAX_LINES = 3000;
const KEY = 'ctt_squawk_lines_v1';
export function squawkStore(box: () => Pick<Storage, 'getItem' | 'setItem'> | null, clock = Date.now) {
  let lines: SquawkLine[] | null = null, dirty: ReturnType<typeof setTimeout> | undefined;
  const subs = new Set<(l: SquawkLine) => void>();
  const all = () => {
    if (!lines) { try { const v = JSON.parse(box()?.getItem(KEY) ?? '[]'); lines = Array.isArray(v) ? v.filter(x => typeof x?.at === 'number' && typeof x?.text === 'string') : []; } catch { lines = []; } }
    return lines;
  };
  const save = () => { dirty = undefined; try { box()?.setItem(KEY, JSON.stringify(all())); } catch { /* storage full or off: this session still has them */ } };
  return {
    all, subscribe: (f: (l: SquawkLine) => void) => { subs.add(f); return () => { subs.delete(f); }; },
    add: (l: SquawkLine) => {
      const text = l.text.replace(/\s+/g, ' ').trim().slice(0, 400);
      if (text.split(' ').length < 2 || all().some(x => x.at === l.at)) return;   // a cough read as a word; the same line sent twice
      lines = [...all().filter(x => clock() - x.at < KEEP_DAYS * 86400_000), { at: l.at, text }].sort((a, b) => a.at - b.at).slice(-MAX_LINES);
      dirty ??= setTimeout(save, 2000); subs.forEach(f => f({ at: l.at, text }));
    },
  };
}
export const squawkLines = squawkStore(() => (typeof window === 'undefined' ? null : window.localStorage));

/** Who the squawk is heard from (owner, 2 Jan 2027: "I don't want to hear the original. Just Baxtor's voice"): Baxtor, unless the original is asked for. */
const HEARD = 'ctt_squawk_original', heardSubs = new Set<() => void>();
export const baxtorReads = () => { try { return localStorage.getItem(HEARD) !== '1'; } catch { return true; } };
export const setBaxtorReads = (on: boolean) => { try { localStorage.setItem(HEARD, on ? '0' : '1'); } catch { /* storage off */ } heardSubs.forEach(f => f()); };
export const onBaxtorReads = (f: () => void) => { heardSubs.add(f); return () => { heardSubs.delete(f); }; };
/** A line as Baxtor says it: whole words, about 15 seconds at most. null: not one of the major ones, or a scrap. */
export function sayLine(text: string): string | null {
  if (!isMajor(text) || text.split(' ').length < 5) return null;
  const t = text.length <= 220 ? text : text.slice(0, 220).replace(/\s+\S*$/, '');
  return t[0].toUpperCase() + t.slice(1);
}

/** What tends to move the market or a stock. */
const MAJOR = /\b(fed|fomc|powell|rate (cut|hike)|cpi|ppi|pce|payrolls?|jobless|gdp|inflation|tariffs?|sanctions?|opec|white house|president|treasury|shutdown|ceasefire|missile|strikes?|war|acquir\w+|acquisition|merger|takeover|buyout|to buy|stake in|halt(s|ed)?|guidance|raises|lowers|cuts|beats|misses|earnings|eps|revenue|upgrades?|downgrades?|fda|approv\w+|bankruptcy|chapter 11|recall|antitrust|investigat\w+|lawsuit|offering|buyback|resign\w*|steps down|steps? down|breaking)\b/i;
export const isMajor = (t: string) => MAJOR.test(t);
const ROOM = 6500;
/** The lines worth telling: within `hours`, about `about` if given. When they don't all fit, the major ones first, then the newest; back in the order they were said. */
export function recallSquawk(lines: SquawkLine[], o: { about?: string | null; hours: number; now: number }): { lines: (SquawkLine & { major: boolean })[]; total: number; since: number | null } {
  const words = (o.about ?? '').toLowerCase().split(/[^a-z0-9&.]+/).filter(w => w.length > 1), near = lines.filter(l => o.now - l.at <= o.hours * 3600_000);
  const hit = near.filter(l => !words.length || words.some(w => l.text.toLowerCase().includes(w))).map(l => ({ ...l, major: isMajor(l.text) })), keep: typeof hit = [];
  let room = ROOM;
  for (const l of [...hit].sort((a, b) => Number(b.major) - Number(a.major) || b.at - a.at)) { const n = l.text.length + 60; if (n > room) break; room -= n; keep.push(l); }
  return { lines: keep.sort((a, b) => a.at - b.at), total: hit.length, since: near[0]?.at ?? null };
}

interface Reader { lang: string; continuous: boolean; interimResults: boolean; processLocally: boolean; start: (t?: MediaStreamTrack) => void; abort: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; onstart: (() => void) | null }
/** Writes down what plays until the stop function is called. `source` is asked again each time Chrome ends a listen, so a restarted squawk is picked up. */
export function writeDown(source: () => MediaStreamTrack | null, onLine: (l: SquawkLine) => void, R: RecClass | null = recClass(), gap = 1000, onReading: (yes: boolean) => void = () => undefined): () => void {
  let on = true, r: Reader | null = null, timer: ReturnType<typeof setTimeout> | undefined, slow = gap;
  const again = (ms: number) => { clearTimeout(timer); if (on) timer = setTimeout(run, ms); };
  const run = () => {
    const track = source();
    if (!on || !R) return;
    /* Chrome reads one thing at a time here: waiting for the name in this same tab comes first. */
    if (!track || track.readyState !== 'live' || wakeIsOn()) { onReading(false); again(gap * 10); return; }
    const x = r = new R() as unknown as Reader, began = Date.now();
    x.lang = 'en-US'; x.continuous = true; x.interimResults = false; x.processLocally = true;
    x.onresult = e => { slow = gap; for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal !== false) onLine({ at: Date.now() + i - e.resultIndex, text: e.results[i][0]?.transcript ?? '' }); };
    x.onerror = () => undefined; x.onstart = () => { if (r === x && slow < gap * 8) onReading(true); };
    x.onend = () => { if (r !== x) return; r = null; slow = Date.now() - began < 1000 ? Math.min(slow * 2, 60_000) : gap; if (slow >= gap * 8) onReading(false); again(slow); };
    try { x.start(track); } catch { r = null; onReading(false); again(60_000); }
  };
  const ask = () => { window.removeEventListener('pointerdown', ask, true); void getPack(R).then(s => { if (s === 'ready') run(); }); };   // Chrome wants a click once for each site, even with the pack already here
  void packState(R).then(s => { if (!on) return; if (s === 'ready') run(); else if (s === 'needed') window.addEventListener('pointerdown', ask, true); });
  return () => { on = false; clearTimeout(timer); if (typeof window !== 'undefined') window.removeEventListener('pointerdown', ask, true); const x = r; r = null; if (x) { x.onresult = x.onerror = x.onend = x.onstart = null; try { x.abort(); } catch { /* not running */ } } };
}
