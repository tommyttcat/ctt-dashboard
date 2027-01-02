/* lib/voice/session.ts — one hold-to-talk conversation with Google's Gemini Live. No React and no browser audio in here: the page hands those in
 * (lib/voice/audio), so scripts/voice.test.mts can run it against a pretend Google.
 *
 * The microphone is heard only while the button is held (plus 0.2 s, so the last word isn't cut). 90 quiet seconds close the line and the mic;
 * the next press picks the conversation up again. */
import type { VoiceSetup } from './setup';

export type Phase = 'off' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ready';
export interface VoiceState { phase: Phase; heard: string; said: string; error: string | null }
export interface Pass { token: string; setup: VoiceSetup; expires: number }
export interface Mic { start: (on: (b64: string) => void) => Promise<void>; stop: () => void; rate: () => number }
export interface Speaker { play: (b64: string) => void; stop: () => void; onIdle: (f: () => void) => void; busy: () => boolean }
export interface Socket { send: (s: string) => void; close: (code?: number, why?: string) => void; onopen: ((e: never) => void) | null; onmessage: ((e: never) => void) | null; onclose: ((e: never) => void) | null }
export interface SessionDeps {
  pass: () => Promise<Pass>; open: (url: string) => Socket; mic: Mic; speaker: Speaker;
  skill: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  on: (s: VoiceState) => void;
}
export const WAIT = { tap: 400, tail: 200, idle: 90_000, answer: 25_000, hold: 60_000 };
const URL_ = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=';
export const WORDS: Record<string, string> = {
  'no-key': 'Voice needs your free Google key. Add it in Vercel as GEMINI_API_KEY, then redeploy.',
  refused: 'Google refused the key. Check GEMINI_API_KEY in Vercel.',
  limit: 'Google’s free limit was reached. Wait a minute and try again.',
  google: 'Google did not answer. Try again.',
  mic: 'The microphone is blocked. Allow it from the icon beside the web address.',
  silent: 'No answer came back. Try again.',
};
const wordsFor = (code: number) => (code === 1011 ? 'Google is busy or the free limit was reached. Wait a minute and try again.' : code === 1007 ? 'Google did not accept the voice setup.' : code === 1008 ? 'Google closed the line. Try again.' : WORDS.google);

interface ServerMsg {
  setupComplete?: object; goAway?: object; toolCall?: { functionCalls?: { id: string; name: string; args?: Record<string, unknown> }[] }; toolCallCancellation?: { ids?: string[] };
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
  serverContent?: { modelTurn?: { parts?: { inlineData?: { data: string } }[] }; inputTranscription?: { text?: string }; outputTranscription?: { text?: string }; interrupted?: boolean; turnComplete?: boolean };
}

export class VoiceSession {
  private s: VoiceState = { phase: 'off', heard: '', said: '', error: null };
  private ws: Socket | null = null; private ready = false; private micOn = false; private capturing = false;
  private held = false; private started = false; private ended = false; private sent = false;
  private chunks: string[] = []; private turnOpen = false; private drop = false; private leaving = false;
  private pass: Pass | null = null; private handle: string | null = null; private cancelled = new Set<string>();
  private timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};

  constructor(private d: SessionDeps) { d.speaker.onIdle(() => { if (this.s.phase === 'speaking' && !this.turnOpen) this.rest(); }); }

  private set(p: Partial<VoiceState>) { this.s = { ...this.s, ...p }; this.d.on(this.s); }
  private after(k: string, ms: number, f: () => void) { clearTimeout(this.timers[k]); this.timers[k] = setTimeout(f, ms); }
  private stopTimer(...k: string[]) { for (const x of k) clearTimeout(this.timers[x]); }
  private send(m: object) { this.ws?.send(JSON.stringify(m)); }

  /** The button goes down. A quick tap only stops the voice. */
  press() {
    if (this.held) return;
    if (this.capturing && this.started) this.finish();   // pressed again within the last word's 0.2 s
    this.held = true; this.started = this.ended = this.sent = false; this.chunks = []; this.capturing = true;
    this.stopTimer('idle');
    this.d.speaker.stop();
    if (this.turnOpen) this.drop = true;
    this.after('tap', WAIT.tap, () => this.begin());
    void this.listen();
  }
  /** The button comes up. */
  release() {
    if (!this.held) return;
    this.held = false;
    this.stopTimer('tap', 'hold');
    if (!this.started) { this.capturing = false; this.chunks = []; if (this.ws) this.rest(); else this.hangUp(); return; }   // a stray tap leaves no mic on
    this.after('tail', WAIT.tail, () => this.finish());
  }
  /** Close everything: the page is going away or the user pressed ×. */
  end() {
    for (const k of Object.keys(this.timers)) clearTimeout(this.timers[k]);
    this.held = this.capturing = this.started = this.turnOpen = this.drop = false; this.chunks = [];
    this.hangUp(); this.d.speaker.stop();
    this.set({ phase: 'off', heard: '', said: '', error: null });
  }

  private begin() {
    this.started = true;
    this.set({ phase: this.ready ? 'listening' : 'connecting', heard: '', said: '', error: null });
    this.after('hold', WAIT.hold, () => this.release());
    if (!this.ws) void this.connect(true);
    this.flush();
  }
  private async listen() {
    if (this.micOn) return;
    this.micOn = true;
    try { await this.d.mic.start(b => { if (!this.capturing) return; this.chunks.push(b); this.flush(); }); if (!this.micOn) this.d.mic.stop(); }
    catch { this.micOn = false; this.fail(WORDS.mic); }
  }
  /** Send what has been said so far, in order, once the line is up. */
  private flush() {
    if (!this.ready || !this.started || (!this.sent && !this.chunks.length)) return;
    if (!this.sent) { this.sent = true; this.send({ realtimeInput: { activityStart: {} } }); if (this.held) this.set({ phase: 'listening' }); }
    for (const data of this.chunks.splice(0)) this.send({ realtimeInput: { audio: { data, mimeType: `audio/pcm;rate=${this.d.mic.rate()}` } } });
    if (this.ended) { this.ended = false; this.started = false; this.turnOpen = true; this.drop = false; this.send({ realtimeInput: { activityEnd: {} } }); this.set({ phase: 'thinking' }); this.waitAnswer(); }
  }
  private finish() {
    this.stopTimer('tail'); this.capturing = false;
    if (!this.sent && !this.chunks.length) { this.started = false; this.rest(); return; }   // nothing was heard (the browser was still asking for the mic)
    this.ended = true; this.waitAnswer(); this.flush();
  }
  private waitAnswer() { this.after('answer', WAIT.answer, () => { this.turnOpen = false; this.fail(WORDS.silent); }); }

  private async connect(retry: boolean) {
    const resume = this.pass && this.handle && this.pass.expires - Date.now() > 60_000 ? this.handle : null;
    const ws0 = {} as Socket; this.ws = ws0;   // holds the place while the pass is fetched
    try { if (!resume) { this.handle = null; this.pass = null; this.pass = await this.d.pass(); } }
    catch (e) { if (this.ws === ws0) { this.ws = null; this.fail(WORDS[(e as Error).message] ?? WORDS.google); } return; }
    if (this.ws !== ws0) return;
    const pass = this.pass!, ws = this.d.open(URL_ + encodeURIComponent(pass.token));
    this.ws = ws; this.ready = false; this.leaving = false;
    ws.onopen = () => ws.send(JSON.stringify({ setup: { ...pass.setup, sessionResumption: resume ? { handle: resume } : {} } }));
    let queue = Promise.resolve();   // messages can arrive as Blobs; keep their order
    ws.onmessage = ((e: { data: string | Blob }) => { queue = queue.then(async () => { const t = typeof e.data === 'string' ? e.data : await e.data.text(); if (this.ws === ws) this.hear(JSON.parse(t)); }).catch(() => undefined); }) as Socket['onmessage'];
    ws.onclose = ((e: { code: number }) => {
      if (this.ws !== ws) return;
      const was = this.ready; this.ws = null; this.ready = false;
      if (!was && resume && retry) { this.handle = null; void this.connect(false); return; }   // could not pick the old talk up: start a new one
      if (!was) { this.handle = null; this.pass = null; }
      if (this.started || this.turnOpen || this.ended) { this.turnOpen = false; this.fail(wordsFor(e.code)); } else this.hangUp();
    }) as Socket['onclose'];
  }

  private hear(m: ServerMsg) {
    if (m.setupComplete) { this.ready = true; this.flush(); if (!this.started && !this.turnOpen) this.rest(); }
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.handle = m.sessionResumptionUpdate.newHandle;
    for (const id of m.toolCallCancellation?.ids ?? []) this.cancelled.add(id);
    if (m.toolCall?.functionCalls?.length) void this.look(m.toolCall.functionCalls);
    const c = m.serverContent;
    if (c) {
      if (this.turnOpen) this.waitAnswer();
      if (c.interrupted) { this.d.speaker.stop(); this.drop = false; }
      if (c.inputTranscription?.text) this.set({ heard: this.s.heard + c.inputTranscription.text });
      if (!this.drop && !this.held) {
        for (const p of c.modelTurn?.parts ?? []) if (p.inlineData?.data) { this.d.speaker.play(p.inlineData.data); if (this.s.phase !== 'speaking') this.set({ phase: 'speaking' }); }
        if (c.outputTranscription?.text) this.set({ said: this.s.said + c.outputTranscription.text });
      }
      if (c.turnComplete) { this.stopTimer('answer'); this.turnOpen = false; this.drop = false; if (!this.held && !this.started && !this.d.speaker.busy()) this.rest(); }
    }
    if (m.goAway) { this.leaving = true; if (!this.turnOpen && !this.started) this.hangUp(); }
  }
  private async look(calls: { id: string; name: string; args?: Record<string, unknown> }[]) {
    const ws = this.ws;
    this.waitAnswer();
    const functionResponses = await Promise.all(calls.map(async f => ({ id: f.id, name: f.name, response: await this.d.skill(f.name, f.args ?? {}) })));
    const left = functionResponses.filter(r => !this.cancelled.delete(r.id));
    if (left.length && this.ws === ws) this.send({ toolResponse: { functionResponses: left } });
  }

  private rest() {
    if (this.leaving) { this.hangUp(); return; }
    if (this.ws && !this.ready) { this.set({ phase: 'connecting' }); return; }
    this.set({ phase: this.ws ? 'ready' : 'off' });
    this.after('idle', WAIT.idle, () => this.hangUp());
  }
  private hangUp() {
    this.stopTimer('idle', 'answer');
    const ws = this.ws; this.ws = null; this.ready = false; this.leaving = false; this.turnOpen = false;
    try { ws?.close?.(1000, 'done'); } catch { /* already closed */ }
    if (this.micOn) { this.micOn = false; this.d.mic.stop(); }
    this.set({ phase: 'off' });
  }
  private fail(error: string) {
    this.stopTimer('answer', 'hold', 'tap', 'tail'); this.capturing = this.started = this.ended = this.held = false; this.chunks = [];
    this.d.speaker.stop(); this.hangUp(); this.set({ error });
  }
}
