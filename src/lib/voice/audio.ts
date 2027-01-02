/* lib/voice/audio.ts — the browser's microphone and speaker for the voice assistant. Mic: 16-bit mono in 0.1 s pieces. Speaker: Google's 24 kHz pieces back to back. */
import type { Mic, Speaker } from './session';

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

export function browserMic(): Mic {
  let ctx: AudioContext | null = null, stream: MediaStream | null = null, rate = 16000, turn = 0;
  const stop = () => { turn++; stream?.getTracks().forEach(t => t.stop()); void ctx?.close().catch(() => undefined); ctx = null; stream = null; };
  return {
    rate: () => rate, stop,
    start: async on => {
      const me = ++turn, st = await openMic();
      if (me !== turn) { st.getTracks().forEach(t => t.stop()); return; }
      stream = st; const c = ctx = new AudioContext({ sampleRate: 16000 }); rate = c.sampleRate;
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      try { await c.audioWorklet.addModule(url); } catch (e) { if (me === turn) throw e; } /* let go while it was starting: not a blocked mic */ finally { URL.revokeObjectURL(url); }
      if (me !== turn) return;
      const node = new AudioWorkletNode(c, 'ctt-mic', { numberOfOutputs: 0 });
      node.port.onmessage = e => on(toB64(e.data as ArrayBuffer));
      c.createMediaStreamSource(st).connect(node);
    },
  };
}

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
