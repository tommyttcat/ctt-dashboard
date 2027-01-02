/* lib/voice/audio.ts — the browser's microphone and speaker for the voice assistant. Mic: 16-bit mono in 0.1 s pieces. Speaker: Google's 24 kHz pieces back to back. */
import type { Mic, Piece, Speaker } from './session';
import { DUCK } from './cutIn';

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

type Input = Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>;
const MIC = 'ctt_voice_mic', PHONE = /iphone|ipad/i, MADE_UP = /\((virtual|aggregate)\)/i, bare = (l: string) => l.replace(/^(default|communications) - /i, '');
/** The real microphones, each once, for the owner to choose from. */
export const realMics = (all: Input[]) => all.filter(d => d.kind === 'audioinput' && d.label && !/^(default|communications)$/.test(d.deviceId) && !MADE_UP.test(d.label));
/** Which microphone to ask for, always by its own id. Left to itself Chrome opened an audio interface with no mic on it while calling the Mac's the default
 *  (owner's Mac, 2 Jan 2027: "I got nothing"), and can take a nearby iPhone. The owner's choice, else the Mac's default unless that is a phone or a made-up
 *  device, else the built-in one. null: names are blank until the mic is allowed once. */
export function pickMic(all: Input[], chosen: string | null = null): string | null {
  const mics = realMics(all), byName = (n: string) => mics.find(d => d.label === n), def = all.find(d => d.kind === 'audioinput' && d.deviceId === 'default');
  const own = mics.find(d => /macbook|imac|built-in|studio display/i.test(d.label)), usual = def ? byName(bare(def.label)) : undefined;
  return ((chosen ? byName(chosen) : undefined) ?? (usual && !PHONE.test(usual.label) ? usual : undefined) ?? own ?? mics.find(d => !PHONE.test(d.label)) ?? mics[0])?.deviceId ?? null;
}
export const listMics = async () => realMics(await navigator.mediaDevices.enumerateDevices().catch(() => [])).map(d => d.label);
export const savedMic = () => localStorage.getItem(MIC);
export const saveMic = (label: string) => localStorage.setItem(MIC, label);
/** Chrome can leave a request for the mic hanging with no answer (seen 2 Jan 2027), so it gets 8 seconds. */
export function inTime<T>(p: Promise<T>, late: (x: T) => void, ms = 8000): Promise<T> {
  return new Promise((yes, no) => {
    let over = false;
    const t = setTimeout(() => { over = true; no(new Error('stuck')); }, ms);
    p.then(x => { if (over) { late(x); return; } clearTimeout(t); yes(x); }, e => { clearTimeout(t); no(e); });
  });
}
const openMic = async (): Promise<MediaStream> => {
  const off = (s: MediaStream) => s.getTracks().forEach(t => t.stop());
  const ask = (id: string | null) => inTime(navigator.mediaDevices.getUserMedia({ audio: { ...(id ? { deviceId: { exact: id } } : {}), channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }), off);
  const pick = async () => pickMic(await navigator.mediaDevices.enumerateDevices().catch(() => []), localStorage.getItem(MIC));
  const id = await pick();
  if (id) return ask(id);
  const st = await ask(null), named = await pick();   // the first time, names appear only once the mic is allowed
  if (!named || st.getAudioTracks()[0]?.getSettings().deviceId === named) return st;
  off(st);
  return ask(named);
};

/** One open microphone: 0.1 s pieces with their loudness (0 to 1). */
async function capture(on: (p: Piece) => void, alive: () => boolean, far?: MediaStream): Promise<{ track: MediaStreamTrack; rate: number; stop: () => void } | null> {
  const st = far ?? await openMic(), sink = far ? new Audio() : null, off = () => { st.getTracks().forEach(t => t.stop()); if (sink) sink.srcObject = null; };
  if (sink) { sink.muted = true; sink.srcObject = st; void sink.play().catch(() => undefined); }   // Chrome only runs sound from another device while an element holds it
  if (!alive()) { off(); return null; }
  const c = new AudioContext({ sampleRate: 16000 }), url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  const wake = () => void c.resume().catch(() => undefined);   // Chrome may hold sound back until the page has had a click or a key
  window.addEventListener('pointerdown', wake, true); window.addEventListener('keydown', wake, true);
  const stop = () => { window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true); off(); if (c.state !== 'closed') void c.close().catch(() => undefined); };
  try { await c.audioWorklet.addModule(url); } catch (e) { stop(); throw e; } finally { URL.revokeObjectURL(url); }
  if (!alive()) { stop(); return null; }
  const node = new AudioWorkletNode(c, 'ctt-mic', { numberOfOutputs: 0 });
  node.port.onmessage = e => on({ data: toB64(e.data as ArrayBuffer), level: loudness(new Int16Array(e.data as ArrayBuffer)) });
  const src = c.createMediaStreamSource(st), out = far ? c.createMediaStreamDestination() : null;
  src.connect(node); if (out) src.connect(out);
  return { track: (out?.stream ?? st).getAudioTracks()[0], rate: c.sampleRate, stop };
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
export async function openEar(on: (p: Piece) => void, alive: () => boolean, far?: MediaStream) { return capture(on, alive, far); }

export function browserSpeaker(): Speaker {
  let ctx: AudioContext | null = null, out: GainNode | null = null, at = 0, idle = () => undefined as void, played: { t: number; level: number }[] = [];
  const on = new Set<AudioBufferSourceNode>();
  /* iPhone and iPad play nothing until the sound is opened inside a tap, and shut it again after a call or a trip to another app. */
  const wake = () => { if (!ctx) { ctx = new AudioContext(); out = ctx.createGain(); out.connect(ctx.destination); } if (ctx.state !== 'running') void ctx.resume().catch(() => undefined); };
  wake(); window.addEventListener('pointerdown', wake, true);
  return {
    busy: () => on.size > 0, onIdle: f => { idle = f; },
    stop: () => { for (const n of on) { n.onended = null; n.stop(); } on.clear(); at = 0; played = []; },
    /* The loudest in the last 0.7 s: the sound takes that long, at most, to come back through the iPad. */
    level: () => { if (!ctx) return 0; const now = ctx.currentTime; played = played.filter(x => x.t > now - 0.7); return played.reduce((m, x) => (x.t <= now ? Math.max(m, x.level) : m), 0); },
    duck: low => { if (ctx && out) out.gain.setTargetAtTime(low ? DUCK : 1, ctx.currentTime, low ? 0.02 : 0.08); },
    play: b64 => {
      const f = pcmToFloat(b64);
      if (!f.length) return;
      wake(); if (!ctx) return;
      const b = ctx.createBuffer(1, f.length, 24000), n = ctx.createBufferSource();
      b.copyToChannel(f, 0); n.buffer = b; n.connect(out!);
      if (at < ctx.currentTime + 0.01) at = ctx.currentTime + 0.25;   // a quarter second in hand, so the first words don't stutter when pieces arrive unevenly
      for (let i = 0; i < f.length; i += 2400) { let e = 0; const end = Math.min(f.length, i + 2400); for (let k = i; k < end; k++) e += f[k] * f[k]; played.push({ t: at + i / 24000, level: Math.sqrt(e / (end - i)) }); }
      n.start(at); at += b.duration; on.add(n);
      n.onended = () => { on.delete(n); if (!on.size) idle(); };
    },
  };
}
