/* lib/voice/tapeLink.ts — TapeDeck in Chrome and the Baxtor app talking on this Mac (owner, 2 Jan 2027: Baxtor "out of TD", but still working its charts).
 * The app listens on 127.0.0.1 only and accepts only pages from our own address; nothing goes through a server, so it costs nothing however long it runs.
 * Both sides read only the messages below: no orders, no positions. Chrome asks once to allow apps on this device. */
import { pickOf } from './voices';
import { VOICE_TFS, type VoicePage, type VoiceTf } from './skills';

export const TAPE_PORT = 47811, AGAIN_MS = 15_000;
export type TapeAsk = { do: 'chart'; s: string | null; tf: VoiceTf | null } | { do: 'page'; page: VoicePage } | { do: 'plan'; s: string } | { do: 'flow'; on: boolean }
  /* The ones below are said only to a TapeDeck that is already open. alerts, favorites: read them again, one was added or removed. clearAlerts: take the messages off the screen. aloud: speak up first, or not. busy: a conversation is on. */
  | { do: 'alerts' } | { do: 'clearAlerts' } | { do: 'favorites' } | { do: 'aloud'; on: boolean } | { do: 'busy'; on: boolean } | { do: 'voice'; voice: string; accent: string };   // voice: speak with this one too
export type TapeSays = { t: 'state'; symbol: string; timeframe: string; page: VoicePage; flow: boolean } | { t: 'press' } | { t: 'release' } | { t: 'told'; text: string } | { t: 'squawk'; at: number; text: string };   // told: what TapeDeck just said aloud; squawk: one line of it, written down
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/, page = (v: unknown): VoicePage | null => (v === 'chart' || v === 'news' || v === 'desk' ? v : null);
const parse = (raw: unknown): Record<string, unknown> => { try { const j = JSON.parse(String(raw)); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
export function readTapeAsk(raw: unknown): TapeAsk | null {
  const m = parse(raw), s = typeof m.s === 'string' && SYM.test(m.s) ? m.s : null, p = page(m.page), tf = VOICE_TFS.find(t => t === m.tf) ?? null;
  if (m.do === 'chart') return s || tf ? { do: 'chart', s, tf } : null;
  if (m.do === 'page') return p ? { do: 'page', page: p } : null;
  if (m.do === 'plan') return s ? { do: 'plan', s } : null;
  if (m.do === 'alerts' || m.do === 'clearAlerts' || m.do === 'favorites') return { do: m.do };
  if (m.do === 'voice') return { do: 'voice', ...pickOf(m) };
  return m.do === 'flow' || m.do === 'aloud' || m.do === 'busy' ? { do: m.do, on: m.on === true } : null;
}
export function readTapeSays(raw: unknown): TapeSays | null {
  const m = parse(raw), p = page(m.page);
  if (m.t === 'press' || m.t === 'release') return { t: m.t };
  if (m.t === 'told') return typeof m.text === 'string' && m.text ? { t: 'told', text: m.text.slice(0, 300) } : null;
  if (m.t === 'squawk') return typeof m.text === 'string' && m.text && typeof m.at === 'number' && m.at > 0 ? { t: 'squawk', at: m.at, text: m.text.slice(0, 400) } : null;
  return m.t === 'state' && typeof m.symbol === 'string' && SYM.test(m.symbol) && p ? { t: 'state', symbol: m.symbol, timeframe: String(m.timeframe ?? '').slice(0, 6), page: p, flow: m.flow === true } : null;
}
/** TapeDeck's end: keeps trying while the page is open. Tries cost nothing; they never leave the Mac. */
export function linkToApp(o: { onAsk: (a: TapeAsk) => void; onState: (on: boolean) => void; open?: (u: string) => WebSocket; again?: number }) {
  let ws: WebSocket | null = null, alive = true, t: ReturnType<typeof setTimeout> | undefined;
  const go = () => {
    if (!alive) return;
    let w: WebSocket;
    try { w = ws = (o.open ?? (u => new WebSocket(u)))(`ws://127.0.0.1:${TAPE_PORT}/tape`); } catch { return; }
    w.onopen = () => { if (alive) o.onState(true); };
    w.onmessage = e => { const a = readTapeAsk(e.data); if (a && alive) o.onAsk(a); };
    w.onclose = () => { if (ws !== w) return; ws = null; if (!alive) return; o.onState(false); t = setTimeout(go, o.again ?? AGAIN_MS); };
  };
  go();
  return { send: (m: TapeSays) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }, stop: () => { alive = false; clearTimeout(t); ws?.close(); ws = null; } };
}
