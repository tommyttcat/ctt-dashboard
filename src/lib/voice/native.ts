/* lib/voice/native.ts — the page's end of the Baxtor Mac app (../baxtor-mac). The app gives three things a web page can't have: Apple's speech reader on
 * this Mac to wait for the name, a picture of the screen, and the link to TapeDeck in Chrome. Everything else is this page. */
import type { Piece } from './session';
import { readTapeSays, type TapeAsk, type TapeSays } from './tapeLink';
import { saidName } from './wake';

type Out = { do: 'hello' } | { do: 'hear'; pcm: string } | { do: 'hush'; drop?: boolean } | { do: 'shot'; id: number } | { do: 'tape'; msg: string; url: string } | { do: 'open'; url: string } | { do: 'busy'; on: boolean };
interface Port { postMessage: (m: Out) => void }
export const nativePort = (): Port | null => (typeof window === 'undefined' ? null : (window as unknown as { webkit?: { messageHandlers?: { baxtor?: Port } } }).webkit?.messageHandlers?.baxtor ?? null);

/** Only sound that could be speech goes to the speech reader, so it rests in a quiet room. Half a second before is included; a stretch ends after 1.2 quiet seconds or 40 in all. */
export function earGate(hear: (pcm: string) => void, hush: () => void, loud = 0.006) {
  let before: string[] = [], on = false, quiet = 0, n = 0;
  const end = () => { if (on) hush(); on = false; before = []; n = 0; };
  return { end, push: (p: Piece) => {
    if (!on) { before.push(p.data); if (before.length > 5) before.shift(); if (p.level < loud) return; on = true; quiet = 0; n = before.length; before.forEach(hear); before = []; return; }
    hear(p.data); n++; quiet = p.level < loud ? quiet + 1 : 0;
    if (quiet >= 12 || n >= 400) end();
  } };
}
export type EarState = 'ready' | 'denied' | 'none';
export function nativeApp(port: Port) {
  let said: ((t: string) => void) | null = null, ids = 0, ear: EarState = 'ready', linked = false;
  const shots = new Map<number, (d: string | null) => void>(), tape = new Set<(m: TapeSays) => void>(), subs = new Set<() => void>();
  (window as unknown as { baxtorNative?: (m: Record<string, unknown>) => void }).baxtorNative = m => {
    if (typeof m.heard === 'string') said?.(m.heard);
    if (m.ear === 'ready' || m.ear === 'denied' || m.ear === 'none') { ear = m.ear; subs.forEach(f => f()); }
    if (typeof m.shot === 'number') { shots.get(m.shot)?.(typeof m.data === 'string' && m.data ? m.data : null); shots.delete(m.shot); }
    if (typeof m.linked === 'boolean') { linked = m.linked; subs.forEach(f => f()); }
    if (typeof m.tape === 'string') { const s = readTapeSays(m.tape); if (s) tape.forEach(f => f(s)); }
  };
  port.postMessage({ do: 'hello' });   // the app answers with the ear, the link and the chart on screen
  const gate = earGate(pcm => port.postMessage({ do: 'hear', pcm }), () => port.postMessage({ do: 'hush' }));
  return {
    ear: () => ear, linked: () => linked, subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    hear: (p: Piece) => { if (said) gate.push(p); },
    /** The same shape as wake.ts's listener. */
    listener: (o: { onName: () => void; onHeard: (t: string) => void }) => {
      const pause = () => { said = null; gate.end(); port.postMessage({ do: 'hush', drop: true }); };   // drop: the same "Baxtor" must not arrive twice
      return { pause, stop: pause, listen: () => { said = t => { if (t.trim()) o.onHeard(t.trim()); if (saidName(t)) { pause(); o.onName(); } }; } };
    },
    shot: () => new Promise<string | null>(r => { const id = ++ids; shots.set(id, r); port.postMessage({ do: 'shot', id }); setTimeout(() => { if (shots.delete(id)) r(null); }, 8000); }),
    /** To TapeDeck, or opens it in Chrome when it isn't there. */
    tape: (a: TapeAsk) => { const q = a.do === 'chart' ? `?${new URLSearchParams({ ...(a.s ? { s: a.s } : {}), ...(a.tf ? { tf: a.tf } : {}) })}` : a.do === 'plan' ? `?s=${a.s}` : ''; port.postMessage({ do: 'tape', msg: JSON.stringify(a), url: `/tapedeck${q}` }); },
    onTape: (f: (m: TapeSays) => void) => { tape.add(f); return () => { tape.delete(f); }; },
    open: (url: string) => port.postMessage({ do: 'open', url }), busy: (on: boolean) => port.postMessage({ do: 'busy', on }),
  };
}
export type NativeApp = ReturnType<typeof nativeApp>;
