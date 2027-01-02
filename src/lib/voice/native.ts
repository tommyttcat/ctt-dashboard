/* lib/voice/native.ts — the page's end of the Baxtor Mac app (../baxtor-mac). The app gives three things a web page can't have: Apple's speech reader on
 * this Mac to wait for the name, a picture of the screen, and the link to TapeDeck in Chrome. Everything else is this page. */
import type { MusicMove } from './music';
import type { Piece } from './session';
import { readTapeSays, type TapeAsk, type TapeSays } from './tapeLink';
import { saidName } from './wake';

/** What the app can do on the Mac itself: read, add a reminder or event, and take back the one it added last. Nothing of the user's own is changed. */
export type MacAsk = { what: 'calendar'; days: number } | { what: 'reminders' } | { what: 'notes'; q: string } | { what: 'note'; note: string }
  | { what: 'addReminder'; title: string; due: number | null; allDay: boolean } | { what: 'addEvent'; title: string; at: number; end: number; allDay: boolean; place: string } | { what: 'undoAdd' } | { what: 'pdf'; data: string }
  | { what: 'spotify'; move: MusicMove; uri?: string; level?: number }
  | { what: 'home'; act: 'list' } | { what: 'home'; act: 'set'; ids: string[]; on: boolean; level?: number }
  | { what: 'claude' } | { what: 'research'; q: string; brief?: string; data?: string };   // the owner's own Claude Code: is it there and signed in; then a question, minutes
const MAC_SAYS: Record<string, string> = { denied: 'The Mac has not allowed it. The user can turn Baxtor on in System Settings, Privacy and Security, under Calendars, Reminders, or Automation for Notes and Spotify', nohome: 'No Kasa devices answered. If macOS asked about devices on the local network, the user should allow it; otherwise System Settings, Privacy and Security, Local Network, and turn Baxtor on', nospotify: 'The Spotify app is not installed on this Mac', silent: 'Spotify is not open or nothing has been played yet', gone: 'That could not be found', which: 'The Baxtor app on the Mac is an older version. The user needs to quit it and open it again', locked: 'That PDF needs a password', noclaude: 'Claude Code is not installed on this Mac yet, so deep research is not ready', signin: 'Claude Code is not signed in with the user\'s Claude plan. They need to open Terminal and run: claude auth login', limit: 'The user\'s Claude plan has reached its usage limit for now', slow: 'Claude took more than 10 minutes, so it was stopped. A narrower question may work', busy: 'Claude is still on the last question', nowhere: 'The Mac has no default calendar or reminders list to put it in' };
type Out = ({ do: 'mac'; id: number } & MacAsk) | { do: 'hello' } | { do: 'hear'; pcm: string } | { do: 'hush'; drop?: boolean } | { do: 'shot'; id: number } | { do: 'tape'; msg: string; url?: string } | { do: 'open'; url: string } | { do: 'busy'; on: boolean };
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
  const macs = new Map<number, (m: Record<string, unknown> | null) => void>();
  const shots = new Map<number, (d: string | null) => void>(), tape = new Set<(m: TapeSays) => void>(), subs = new Set<() => void>();
  (window as unknown as { baxtorNative?: (m: Record<string, unknown>) => void }).baxtorNative = m => {
    if (typeof m.heard === 'string') said?.(m.heard);
    if (m.ear === 'ready' || m.ear === 'denied' || m.ear === 'none') { ear = m.ear; subs.forEach(f => f()); }
    if (typeof m.shot === 'number') { shots.get(m.shot)?.(typeof m.data === 'string' && m.data ? m.data : null); shots.delete(m.shot); }
    if (typeof m.mac === 'number') { macs.get(m.mac)?.(m); macs.delete(m.mac); }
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
    /** The Mac's own Calendar, Reminders and Notes. The first time, macOS asks the user and this can run out of time. */
    mac: async (a: MacAsk): Promise<unknown> => {
      const m = await new Promise<Record<string, unknown> | null>(r => { const id = ++ids; macs.set(id, r); port.postMessage({ do: 'mac', id, ...a }); setTimeout(() => { if (macs.delete(id)) r(null); }, a.what === 'research' ? 11 * 60_000 : 20_000); });
      if (!m) throw new Error('The Mac did not answer in time. If it is asking the user to allow something, they should allow it and ask again');
      if (m.error) throw new Error(MAC_SAYS[String(m.error)] ?? 'The Mac could not do that');
      return m.data;
    },
    /** To TapeDeck, or opens it in Chrome when it isn't there. */
    tape: (a: TapeAsk) => { const q = a.do === 'chart' ? `?${new URLSearchParams({ ...(a.s ? { s: a.s } : {}), ...(a.tf ? { tf: a.tf } : {}) })}` : a.do === 'plan' ? `?s=${a.s}` : ''; port.postMessage({ do: 'tape', msg: JSON.stringify(a), url: `/tapedeck${q}` }); },
    /** To TapeDeck only if it is there; never opens it. */
    whisper: (a: TapeAsk) => { if (linked) port.postMessage({ do: 'tape', msg: JSON.stringify(a) }); },
    onTape: (f: (m: TapeSays) => void) => { tape.add(f); return () => { tape.delete(f); }; },
    open: (url: string) => port.postMessage({ do: 'open', url }), busy: (on: boolean) => port.postMessage({ do: 'busy', on }),
  };
}
export type NativeApp = ReturnType<typeof nativeApp>;
