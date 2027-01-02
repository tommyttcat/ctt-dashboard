/* lib/voice/audio.ts — the browser's microphone and speaker for the voice assistant. Mic: 16-bit mono in 0.1 s pieces. Speaker: Google's 24 kHz pieces back to back. */
import type { Mic, Piece, Speaker } from './session';

const WORKLET = `registerProcessor('ctt-mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Int16Array(Math.round(sampleRate / 10)); this.n = 0; }
  process(i) { const c = i[0] && i[0][0]; if (c) for (const x of c) { this.b[this.n++] = Math.max(-1, Math.min(1, x)) * 32767; if (this.n === this.b.length) { this.port.postMessage(this.b.slice().buffer); this.n = 0; } } return true; }
});`;
export function toB64(buf: ArrayBuffer): string {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function pcmToFloat(b64: string): Float32Array<ArrayBuffer> {
  const s = atob(b64), n = s.length >> 1, out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = s.charCodeAt(2 * i) | (s.charCodeAt(2 * i + 1) << 8); out[i] = (v > 32767 ? v - 65536 : v) / 32768; }
  return out;
}

/** A Mac can hand Chrome a nearby iPhone or iPad as its microphone (owner, 2 Jan 2027: "why are we using the phone mic"). When the default is one,
 *  the computer's own mic, else any other; null = the default is fine (the Mac's own, or a headset the owner chose). Names are blank until the mic is allowed. */
export function pickMic(all: Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>[]): string | null {
  const phone = /iphone|ipad/i, mics = all.filter(d => d.kind === 'audioinput' && d.label), def = mics.find(d => d.deviceId === 'default') ?? mics[0];
  if (!def || !phone.test(def.label)) return null;
  const rest = mics.filter(d => !phone.test(d.label) && d.deviceId !== 'default');
  return (rest.find(d => /macbook|imac|built-in|studio display/i.test(d.label)) ?? rest[0])?.deviceId ?? null;
}
const openMic = async (): Promise<MediaStream> => {
  const ask = (id: string | null) => navigator.mediaDevices.getUserMedia({ audio: { ...(id ? { deviceId: { ideal: id } } : {}), channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const pick = async () => pickMic(await navigator.mediaDevices.enumerateDevices().catch(() => []));
  const id = await pick(), st = await ask(id);
  if (id) return st;
  const late = await pick();   // the first time, names appear only once the mic is allowed
  if (!late) return st;
  st.getTracks().forEach(t => t.stop());
  return ask(late);
};

/** One open microphone: 0.1 s pieces with their loudness (0 to 1). */
async function capture(on: (p: Piece) => void, alive: () => boolean): Promise<{ track: MediaStreamTrack; rate: number; stop: () => void } | null> {
  const st = await openMic(), off = () => st.getTracks().forEach(t => t.stop());
  if (!alive()) { off(); return null; }
  const c = new AudioContext({ sampleRate: 16000 }), url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  const wake = () => void c.resume().catch(() => undefined);   // Chrome may hold sound back until the page has had a click or a key
  window.addEventListener('pointerdown', wake, true); window.addEventListener('keydown', wake, true);
  const stop = () => { window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true); off(); if (c.state !== 'closed') void c.close().catch(() => undefined); };
  try { await c.audioWorklet.addModule(url); } catch (e) { stop(); throw e; } finally { URL.revokeObjectURL(url); }
  if (!alive()) { stop(); return null; }
  const node = new AudioWorkletNode(c, 'ctt-mic', { numberOfOutputs: 0 });
  node.port.onmessage = e => on({ data: toB64(e.data as ArrayBuffer), level: loudness(new Int16Array(e.data as ArrayBuffer)) });
  c.createMediaStreamSource(st).connect(node);
  return { track: st.getAudioTracks()[0], rate: c.sampleRate, stop };
}
export function loudness(a: Int16Array): number { let s = 0; for (const x of a) s += x * x; return a.length ? Math.sqrt(s / a.length) / 32768 : 0; }

export function browserMic(): Mic {
  let open: { stop: () => void } | null = null, rate = 16000, turn = 0;
  return {
    rate: () => rate, stop: () => { turn++; open?.stop(); open = null; },
    start: async on => { const me = ++turn, c = await capture(p => on(p.data), () => me === turn); if (c) { open = c; rate = c.rate; } },
  };
}
/** The microphone for "Baxtor": stays open while that is on. Its sound stays in the page unless a conversation is running (session.feed). */
export async function openEar(on: (p: Piece) => void, alive: () => boolean) { return capture(on, alive); }

export function browserSpeaker(): Speaker {
  let ctx: AudioContext | null = null, at = 0, idle = () => undefined as void;
  const on = new Set<AudioBufferSourceNode>();
  return {
    busy: () => on.size > 0, onIdle: f => { idle = f; },
    stop: () => { for (const n of on) { n.onended = null; n.stop(); } on.clear(); at = 0; },
    play: b64 => {
      const f = pcmToFloat(b64);
      if (!f.length) return;
      ctx ??= new AudioContext(); void ctx.resume();
      const b = ctx.createBuffer(1, f.length, 24000), n = ctx.createBufferSource();
      b.copyToChannel(f, 0); n.buffer = b; n.connect(ctx.destination);
      at = Math.max(at, ctx.currentTime + 0.05); n.start(at); at += b.duration; on.add(n);
      n.onended = () => { on.delete(n); if (!on.size) idle(); };
    },
  };
}
