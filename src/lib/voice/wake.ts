/* lib/voice/wake.ts — waits for the word "Baxtor" (owner, 2 Jan 2027: no keys). Chrome's own speech reader, ON THIS COMPUTER ONLY: `processLocally` is always
 * set, and when Chrome has no speech pack here this stays off rather than use its online service. Nothing heard while waiting is kept or sent. */

interface Rec { lang: string; continuous: boolean; interimResults: boolean; processLocally: boolean; start: (t?: MediaStreamTrack) => void; abort: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
export interface RecClass { new (): Rec; available?: (o: object) => Promise<string>; install?: (o: object) => Promise<boolean> }
const PACK = { langs: ['en-US'], processLocally: true };

/** The name, and the ways a speech reader commonly mishears it. */
export const saidName = (t: string) => /\b(baxtor|baxter|baxster|bakster|backster|back ster|bax ter|bax tor)('?s)?\b/i.test(t);
export const recClass = (): RecClass | null => (typeof window === 'undefined' ? null : (window as unknown as { SpeechRecognition?: RecClass }).SpeechRecognition ?? null);

export type PackState = 'ready' | 'needed' | 'none';
/** This browser can listen for the name on the device itself (every browser on an iPhone or iPad cannot). */
export const canListen = () => { const R = recClass(); return !!R?.available && 'processLocally' in R.prototype; };
export async function packState(R = recClass()): Promise<PackState> {
  if (!R?.available || !('processLocally' in R.prototype)) return 'none';
  const s = await R.available(PACK).catch(() => 'unavailable');
  return s === 'available' ? 'ready' : s === 'downloadable' || s === 'downloading' ? 'needed' : 'none';
}
/** Chrome's own download of its English speech pack. Only from a click. Chrome's answer can hang, so the pack itself is looked for too. */
export async function getPack(R = recClass(), limit = 240_000, step = 1500): Promise<'ready' | 'refused' | 'slow'> {
  let said: boolean | null = null;
  const until = Date.now() + limit;
  void Promise.resolve(R?.install?.(PACK)).then(x => { said = x === true; }, () => { said = false; });
  for (;;) {
    await new Promise(r => setTimeout(r, Math.min(step, 300)));
    if ((await packState(R)) === 'ready') return 'ready';
    if (said === false) return 'refused';
    if (Date.now() > until) return 'slow';
    await new Promise(r => setTimeout(r, step));
  }
}

let waitingFor = 0;
/** Is this tab waiting for the name? */
export const wakeIsOn = () => waitingFor > 0;
/** Listens until `stop`; `pause` while a conversation is on. */
export function wakeListener(o: { track: MediaStreamTrack; onName: () => void; onHeard?: (t: string) => void; onDead: (why: string) => void; R?: RecClass | null; gap?: number }) {
  const R = o.R ?? recClass();
  let rec: Rec | null = null, on = false, quick = 0, last = '', timer: ReturnType<typeof setTimeout> | undefined, mine = false;
  const count = (x: boolean) => { if (x !== mine) { mine = x; waitingFor += x ? 1 : -1; } };
  const halt = () => { clearTimeout(timer); const r = rec; rec = null; if (r) { r.onresult = r.onerror = r.onend = null; try { r.abort(); } catch { /* not running */ } } };
  const dead = (why: string) => { on = false; halt(); count(false); o.onDead(why); };
  const run = () => {
    if (!on || rec || !R) return;
    const r = rec = new R(), began = Date.now();
    r.lang = 'en-US'; r.continuous = true; r.interimResults = true; r.processLocally = true;
    /* No `phrases`: favouring the name makes Chrome's reader repeat it at any sound (measured 2 Jan 2027: "Baxter Baxter Baxter…"); without, it hears it well. */
    r.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0]?.transcript ?? ''; if (t.trim()) o.onHeard?.(t.trim()); if (saidName(t)) { on = false; halt(); o.onName(); return; } } };
    r.onerror = e => { last = e.error; if (/not-allowed|language-not-supported/.test(e.error)) dead(e.error); };
    r.onend = () => { if (rec !== r) return; rec = null; quick = Date.now() - began < 1000 ? quick + 1 : 0; if (quick > 8) { dead(last ? `it keeps stopping: ${last}` : 'it keeps stopping'); return; } timer = setTimeout(run, o.gap ?? 250); };   // Chrome ends a long listen by itself
    try { r.start(o.track); } catch { dead('would not start'); }
  };
  return { listen: () => { if (on) return; on = true; count(true); quick = 0; run(); }, pause: () => { on = false; halt(); }, stop: () => { on = false; halt(); count(false); } };
}
