/* lib/voice/session.ts — one hold-to-talk conversation with Google's Gemini Live. No React and no browser audio in here: the page hands those in
 * (lib/voice/audio), so scripts/voice.test.mts can run it against a pretend Google.
 *
 * The microphone is heard only while the button is held (plus 0.2 s, so the last word isn't cut). 90 quiet seconds close the line and the mic;
 * the next press picks the conversation up again.
 *
 * Hands-free (after "Baxtor", lib/voice/wake): `converse` starts a turn, `feed` brings the sound, a pause (WAIT.quiet) ends the turn, and after each
 * answer there are 30 seconds to say more without the name. The owner can also cut in while it thinks or talks (lib/voice/cutIn). Anything else `feed` brings
 * is dropped here and never sent. */
import { cutIn } from './cutIn';
import type { VoiceSetup } from './setup';

export type Phase = 'off' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ready' | 'open';   // open: hands-free, waiting for a follow-up
export interface Piece { data: string; level: number }   // 0.1 s of sound
export interface VoiceState { phase: Phase; heard: string; said: string; error: string | null }
export interface Pass { token: string; setup: VoiceSetup; expires: number }
export interface Mic { start: (on: (b64: string) => void) => Promise<void>; stop: () => void; rate: () => number }
export interface Speaker { play: (b64: string) => void; stop: () => void; onIdle: (f: () => void) => void; busy: () => boolean; level: () => number; duck: (low: boolean) => void }
export interface Socket { send: (s: string) => void; close: (code?: number, why?: string) => void; onopen: ((e: never) => void) | null; onmessage: ((e: never) => void) | null; onclose: ((e: never) => void) | null }
export interface SessionDeps {
  pass: () => Promise<Pass>; open: (url: string) => Socket; mic: Mic; speaker: Speaker;
  skill: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  on: (s: VoiceState) => void;
  eye?: () => string | null;   // a picture of the screen (JPEG), only while the owner shares it (lib/voice/eye)
  done?: (heard: string, said: string) => void;   // one question and its answer, finished
}
export const WAIT = { tap: 400, tail: 200, idle: 110_000, answer: 25_000, hold: 60_000, quiet: 1200, first: 2000, more: 30_000, echo: 500, longest: 30_000, deaf: 3000 };
// quiet: how long a pause ends the turn. 0.5 s was too short to get a command out (owner, 2 Jan 2027: "keep getting cut off"), so 1.2. first: the pause allowed after "Baxtor", before the command.
// idle: just under Google's own 120 s.
const PIECE = 100;
/** Speech against the room: louder than three times the room's own level, which it learns as it goes. `on`: already talking, so a softer word still counts. */
export function speechGate() {
  let room = 0.004;
  const over = () => Math.max(0.012, room * 3), soft = () => Math.max(0.008, room * 1.8);
  return Object.assign((level: number, on = false) => { const talk = level > (on ? soft() : over()); room += (level - room) * (talk ? 0.005 : 0.1); return talk; }, { over });
}
const URL_ = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=';
export const WORDS: Record<string, string> = {
  stuck: 'Chrome is not handing over the microphone. Quit Chrome completely (Cmd+Q), open it again and retry.',
  'no-key': 'Voice needs your free Google key. Add it in Vercel as GEMINI_API_KEY, then redeploy.',
  refused: 'Google refused the key. Check GEMINI_API_KEY in Vercel.',
  limit: 'Google’s free limit was reached. Wait a minute and try again.',
  google: 'Google did not answer. Try again.',
  mic: 'The microphone is blocked. Allow it from the icon beside the web address.',
  silent: 'No answer came back. Try again.',
  deaf: 'Chrome is holding the microphone back. Click anywhere on the page, then say it again.',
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
  private typed: string | null = null;
  private chunks: string[] = []; private turnOpen = false; private drop = false; private leaving = false;
  private pass: Pass | null = null; private handle: string | null = null; private cancelled = new Set<string>();
  private hands = false; private mode: 'talk' | 'wait' | null = null; private quiet = 0; private spoke = false; private long = 0; private loud = 0; private ring: string[] = []; private talking = speechGate(); private cut = cutIn(); private lastFeed = 0;
  private timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};

  constructor(private d: SessionDeps) { d.speaker.onIdle(() => { if (this.s.phase === 'speaking' && !this.turnOpen) this.rest(); }); }

  private set(p: Partial<VoiceState>) { this.s = { ...this.s, ...p }; this.d.on(this.s); }
  private after(k: string, ms: number, f: () => void) { clearTimeout(this.timers[k]); this.timers[k] = setTimeout(f, ms); }
  private stopTimer(...k: string[]) { for (const x of k) clearTimeout(this.timers[x]); }
  private send(m: object) { this.ws?.send(JSON.stringify(m)); }

  /** The button goes down. A quick tap only stops the voice. */
  press() {
    if (this.held) return;
    this.typed = null; this.hands = false; this.mode = null; this.stopTimer('deaf');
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
  /** "Baxtor" was heard; `before` is the last moment of sound, so a question said in the same breath is not lost. */
  converse(before: string[]) {
    if (this.held || this.started || this.turnOpen) return;
    this.hands = true; this.d.speaker.stop(); this.turn(before, false);
    this.after('deaf', WAIT.deaf, () => this.fail(WORDS.deaf));
  }
  /** A question by button (the iPad's routines), answered aloud like a spoken one. false while something else is going on. */
  ask(text: string): boolean {
    if (this.held || this.started || this.turnOpen || this.typed) return false;
    this.hands = true; this.mode = null; this.ring = []; this.stopTimer('idle', 'deaf'); this.d.speaker.stop();
    this.turns++; this.typed = text;
    this.set({ phase: this.ready ? 'thinking' : 'connecting', heard: text, said: '', error: null });
    if (!this.ws) void this.connect(true);
    this.waitAnswer(); this.flush();
    return true;
  }
  private look1() { const data = this.d.eye?.(); if (data) this.send({ realtimeInput: { video: { data, mimeType: 'image/jpeg' } } }); }
  /** How many times the user has spoken or asked, and what was last heard: deleting needs a yes said after the question. */
  turns = 0;
  get heard() { return this.s.heard; }
  private turn(before: string[], spoke = true) {
    this.turns++;
    this.stopTimer('idle');
    this.started = true; this.ended = this.sent = this.capturing = false; this.chunks = [...before]; this.ring = [];
    this.mode = 'talk'; this.quiet = this.long = this.loud = 0; this.spoke = spoke;
    this.set({ phase: this.ready ? 'listening' : 'connecting', heard: '', said: '', error: null });
    if (!this.ws) void this.connect(true);
    this.flush();
  }
  /** Sound from the open microphone. Used only inside a hands-free conversation. */
  feed(p: Piece) {
    this.lastFeed = Date.now();
    if (this.hands && !this.mode && !this.held && !this.started && !this.typed && (this.turnOpen || this.d.speaker.busy())) { this.over(p); return; }
    const talk = this.talking(p.level, this.mode === 'talk' && this.spoke);
    if (!this.hands || !this.mode) return;
    this.stopTimer('deaf');
    this.quiet = talk ? 0 : this.quiet + PIECE; this.long += PIECE;
    if (this.mode === 'talk') {
      if (talk) this.spoke = true;
      this.chunks.push(p.data); this.flush();
      if (this.quiet >= (this.spoke ? WAIT.quiet : WAIT.first) || this.long >= WAIT.longest) { this.mode = null; this.finish(); }
      return;
    }
    if (this.long <= WAIT.echo) return;   // the end of the answer, still in the room or on its way from the iPad
    this.ring.push(p.data); if (this.ring.length > 5) this.ring.shift();
    this.loud = talk ? this.loud + 1 : 0;
    if (this.loud >= 2) this.turn(this.ring);
    else if (this.long >= WAIT.more) { this.hands = false; this.mode = null; this.ring = []; this.rest(); }
  }
  /** Sound while it thinks or talks. Nothing is sent unless it turns out to be the owner; then the last second goes with it, so the first words are kept. */
  private over(p: Piece) {
    this.ring.push(p.data); if (this.ring.length > 10) this.ring.shift();
    const c = this.cut.push(p.level, this.d.speaker.level(), this.talking.over());
    if (c === 'duck') this.d.speaker.duck(true);
    else if (c === 'back') this.d.speaker.duck(false);
    else if (c === 'cut') {
      const before = this.ring;
      if (this.s.said) this.d.done?.(this.s.heard, this.s.said);
      if (this.turnOpen) { this.turnOpen = false; this.drop = true; }
      this.stopTimer('answer'); this.d.speaker.stop(); this.d.speaker.duck(false); this.turn(before);
    }
  }
  /** Close everything: the page is going away or the user pressed ×. */
  end() {
    for (const k of Object.keys(this.timers)) clearTimeout(this.timers[k]);
    this.held = this.capturing = this.started = this.turnOpen = this.drop = this.ended = false; this.chunks = []; this.typed = null;
    this.hangUp(); this.d.speaker.stop();
    this.set({ phase: 'off', heard: '', said: '', error: null });
  }

  private begin() {
    this.turns++;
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
    catch (e) { this.micOn = false; this.fail((e as Error)?.message === 'stuck' ? WORDS.stuck : WORDS.mic); }
  }
  /** Send what has been said so far, in order, once the line is up. */
  private flush() {
    if (this.ready && this.typed) { const text = this.typed; this.typed = null; this.turnOpen = true; this.drop = false; this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } }); this.set({ phase: 'thinking' }); this.waitAnswer(); return; }
    if (!this.ready || !this.started || (!this.sent && !this.chunks.length)) return;
    if (!this.sent) { this.sent = true; this.send({ realtimeInput: { activityStart: {} } }); if (this.held || this.mode === 'talk') this.set({ phase: 'listening' }); }
    for (const data of this.chunks.splice(0)) this.send({ realtimeInput: { audio: { data, mimeType: `audio/pcm;rate=${this.d.mic.rate()}` } } });
    if (this.ended) { this.ended = false; this.started = false; this.turnOpen = true; this.drop = false; this.look1(); this.send({ realtimeInput: { activityEnd: {} } }); this.set({ phase: 'thinking' }); this.waitAnswer(); }
  }
  private finish() {
    this.stopTimer('tail'); this.capturing = false; this.ring = []; this.cut.reset(); this.d.speaker.duck(false);
    if (Date.now() - this.lastFeed < 1000) this.hands = true;   // Space was held, but the microphone is open anyway: go on without it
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
      if (this.started || this.turnOpen || this.ended || this.typed) { this.turnOpen = false; this.fail(wordsFor(e.code)); } else this.hangUp();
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
      if (c.turnComplete) { if (this.turnOpen && !this.held) this.d.done?.(this.s.heard, this.s.said); this.stopTimer('answer'); this.turnOpen = false; this.drop = false; if (!this.held && !this.started && !this.d.speaker.busy()) this.rest(); }
    }
    if (m.goAway) { this.leaving = true; if (!this.turnOpen && !this.started) this.hangUp(); }
  }
  private async look(calls: { id: string; name: string; args?: Record<string, unknown> }[]) {
    const ws = this.ws;
    this.waitAnswer();
    const functionResponses = await Promise.all(calls.map(async f => ({ id: f.id, name: f.name, response: await this.d.skill(f.name, f.args ?? {}) })));
    /* He sometimes asks, looks up, then asks the same again in one answer (owner, 2 Jan 2027: "its repeating twice sometimes"). So the look-up says what he already said. */
    const before = this.s.said.trim().slice(-400);
    const left = functionResponses.filter(r => !this.cancelled.delete(r.id)).map(r => (before ? { ...r, response: { ...r.response, alreadySaidAloud: before, rule: 'The user has heard that. Do not say or ask any of it again. Say only what is new, or nothing' } } : r));
    if (left.length && this.ws === ws) this.send({ toolResponse: { functionResponses: left } });
  }

  private rest() {
    if (this.leaving) { this.hangUp(); return; }
    if (this.ws && !this.ready) { this.set({ phase: 'connecting' }); return; }
    if (this.hands && this.ws) { if (this.mode !== 'wait') { this.mode = 'wait'; this.long = this.loud = 0; this.ring = []; this.set({ phase: 'open' }); } return; }
    this.set({ phase: this.ws ? 'ready' : 'off' });
    this.after('idle', WAIT.idle, () => this.hangUp());
  }
  private hangUp() {
    this.stopTimer('idle', 'answer', 'deaf'); this.hands = false; this.mode = null; this.ring = [];
    const ws = this.ws; this.ws = null; this.ready = false; this.leaving = false; this.turnOpen = false;
    try { ws?.close?.(1000, 'done'); } catch { /* already closed */ }
    if (this.micOn) { this.micOn = false; this.d.mic.stop(); }
    this.set({ phase: 'off' });
  }
  private fail(error: string) {
    this.stopTimer('answer', 'hold', 'tap', 'tail'); this.capturing = this.started = this.ended = this.held = false; this.chunks = []; this.typed = null;
    this.d.speaker.stop(); this.hangUp(); this.set({ error });
  }
}
