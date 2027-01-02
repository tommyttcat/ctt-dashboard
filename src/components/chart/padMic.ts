'use client';

/* components/chart/padMic.ts — the iPad as Baxtor's microphone (owner, 2 Jan 2027: "add the ipad mic"; the Mac's own is off while its lid is shut).
 * macOS cannot use an iPad as a mic, so the iPad's remote page (/tapedeck/remote, BaxtorRemote) sends its mic straight to the Mac's TapeDeck over their own network (WebRTC), the squawk link the
 * other way round. api/admin/squawk/relay only introduces them. No STUN / TURN: same Wi-Fi only, and the sound never passes a server of ours.
 * Both pages hold the mic permission, so both show each other their real address (without it Chrome hides it behind a .local name that may not resolve).
 *
 * The same link carries the remote's taps to the Mac and what Baxtor hears and says back (PadAsk, MacSays); no request is made for those.
 *
 * Cost: one KV read a look. The Mac looks every 3 s for 3 minutes, then every 15 s, as the squawk link does; connected, neither side asks anything. */
import type { Phase } from '@/lib/voice/session';
import { gathered } from './squawkRelay';

const URL_ = '/api/admin/squawk/relay', wait = (ms: number) => new Promise(r => setTimeout(r, ms));
export const PAD_MIC = 'iPad (Baxtor remote)';
/** What the remote may ask of the Mac. Nothing here can trade. */
export type PadAsk = { do: 'talk' } | { do: 'stop' } | { do: 'clear' } | { do: 'routine'; name: string } | { do: 'page'; page: 'chart' | 'news' | 'desk' };
export interface MacSays { phase: Phase; heard: string; said: string; error: string | null; page: string; board: boolean; routines: string[] }
/** Only the commands above get through, whatever arrives. */
export function readAsk(raw: unknown): PadAsk | null {
  let m: { do?: unknown; name?: unknown; page?: unknown };
  try { m = JSON.parse(String(raw)) ?? {}; } catch { return null; }
  if (m.do === 'talk' || m.do === 'stop' || m.do === 'clear') return { do: m.do };
  if (m.do === 'routine' && typeof m.name === 'string' && m.name.trim()) return { do: 'routine', name: m.name.trim().slice(0, 60) };
  if (m.do === 'page' && (m.page === 'chart' || m.page === 'news' || m.page === 'desk')) return { do: 'page', page: m.page };
  return null;
}
export const onIpad = () => typeof navigator !== 'undefined' && (/iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
const get = (q: string) => fetch(`${URL_}?kind=mic&${q}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
const post = (body: object) => fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'mic', ...body }) }).then(r => (r.ok ? r.json() : null)).catch(() => null);
export const lookEvery = (since: number) => (since < 180_000 ? 3000 : 15_000);

/** Calls back once when the link is gone. A short drop ("disconnected") often mends itself, so it gets 6 seconds. */
function whenLost(pc: RTCPeerConnection, lost: () => void): void {
  let over = false;
  const end = () => { if (!over) { over = true; pc.close(); lost(); } };
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') end();
    else if (pc.connectionState === 'disconnected') setTimeout(() => { if (pc.connectionState !== 'connected') end(); }, 6000);
  });
}
const joined = (pc: RTCPeerConnection, ms: number) => new Promise<boolean>(r => {
  if (pc.connectionState === 'connected') { r(true); return; }
  const t = setTimeout(() => r(false), ms);
  pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'connected') { clearTimeout(t); r(true); } });
});

export interface PadLink { stream: MediaStream; stop: () => void; tell: (m: MacSays) => void }
let seen = '';   // the last note answered, kept across waits: an old one stays up for a minute and must not be answered twice
/** Mac: waits for the iPad and gives its sound. null when `alive` ends first. */
export async function waitForPad(alive: () => boolean, onLost: () => void, onFail: () => void, onAsk: (a: PadAsk) => void): Promise<PadLink | null> {
  const began = Date.now();
  while (alive()) {
    const ask = (await get('role=mac'))?.ask as { id: string; sdp: string } | undefined;
    if (!alive()) return null;
    if (ask?.id && ask.id !== seen) {
      seen = ask.id;
      const pc = new RTCPeerConnection();
      let line: RTCDataChannel | null = null, latest = '';
      const flush = () => { if (line?.readyState === 'open' && latest) line.send(latest); };
      pc.ondatachannel = e => { line = e.channel; line.onopen = flush; line.onmessage = x => { const a = readAsk(x.data); if (a && alive()) onAsk(a); }; flush(); };
      const got = new Promise<MediaStream>(r => { pc.ontrack = e => r(new MediaStream([e.track])); });
      try {
        await pc.setRemoteDescription({ type: 'offer', sdp: ask.sdp });
        await pc.setLocalDescription(await pc.createAnswer());
        await gathered(pc);
        await post({ role: 'mac', id: ask.id, sdp: pc.localDescription!.sdp });
        if (await joined(pc, 12_000)) {
          const stream = await got;
          if (!alive()) { pc.close(); return null; }
          let over = false;
          whenLost(pc, () => { if (!over) onLost(); });
          return { stream, tell: m => { latest = JSON.stringify(m); flush(); }, stop: () => { over = true; pc.close(); } };
        }
        if (alive()) onFail();
      } catch { /* a broken note: wait for the next */ }
      pc.close();
    }
    await wait(lookEvery(Date.now() - began));
  }
  return null;
}

export type PadMicState = 'off' | 'asking' | 'on' | 'no-answer' | 'blocked';
const TRIES = 3;
/** iPad: call it from a tap. Sends the mic until stopped, and finds the Mac again by itself when the link drops. */
export function sendPadMic(onState: (s: PadMicState) => void, onMac: (m: MacSays) => void): { stop: () => void; tell: (a: PadAsk) => void } {
  let line: RTCDataChannel | null = null;
  let on = true, pc: RTCPeerConnection | null = null, mic: MediaStream | null = null, lock: { release: () => Promise<void> } | null = null;
  const stop = (s: PadMicState = 'off') => { if (!on) return; on = false; pc?.close(); mic?.getTracks().forEach(t => t.stop()); void lock?.release().catch(() => undefined); document.removeEventListener('visibilitychange', awake); onState(s); };
  /* The iPad stops the mic when its screen sleeps, so the screen is kept on. iPadOS drops this each time the page is hidden. */
  const awake = () => { if (on && document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then(l => { if (on) lock = l; else void l.release(); }, () => undefined); };
  const connect = async (): Promise<boolean> => {
    const p = pc = new RTCPeerConnection();
    for (const t of mic!.getAudioTracks()) p.addTrack(t, mic!);
    const ch = line = p.createDataChannel('baxtor');
    ch.onmessage = e => { try { if (on) onMac(JSON.parse(e.data) as MacSays); } catch { /* not ours */ } };
    await p.setLocalDescription(await p.createOffer());
    await gathered(p);
    const r = await post({ role: 'pad', sdp: p.localDescription!.sdp });
    for (let i = 0; r?.id && i < 27 && on; i++) {   // about 40 s: longer than the Mac's slowest look
      await wait(1500);
      const a = on ? await get(`role=pad&id=${r.id}`) : null;
      if (!a?.sdp) continue;
      await p.setRemoteDescription({ type: 'answer', sdp: a.sdp });
      if (!(await joined(p, 12_000))) break;
      if (on) { onState('on'); whenLost(p, () => { if (on) void find(); }); }
      return true;
    }
    p.close();
    return false;
  };
  const find = async () => {
    onState('asking');
    for (let n = 0; n < TRIES && on; n++) if (await connect().catch(() => false)) return;
    stop('no-answer');
  };
  void (async () => {
    onState('asking');
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch { stop('blocked'); return; }
    if (!on) { mic.getTracks().forEach(t => t.stop()); return; }
    mic.getAudioTracks()[0].onended = () => stop('blocked');
    document.addEventListener('visibilitychange', awake); awake();
    await find();
  })();
  return { stop: () => stop(), tell: a => { if (line?.readyState === 'open') line.send(JSON.stringify(a)); } };
}
