/* lib/voice/reader.ts — Baxtor reading something out without being asked (squawk, alerts) in the same Google voice he talks with (owner, 2 Jan 2027).
 * One line to Gemini Live that only reads aloud; its setup is locked into the pass on the server (api/admin/chart/voice, { read: true }). Google's free tier
 * sets no count of requests on this model, only tokens a minute. A pass is needed only after 100 quiet seconds. If no sound comes in 7 seconds the
 * computer's own voice says it instead, and keeps doing so for 5 minutes. The words read out go to Google. */
import { hush as hushMac, speak as speakMac } from './aloud';
import { browserSpeaker } from './audio';
import type { Pass, Socket, Speaker } from './session';
import { savedVoice } from './voices';

export const READ = { late: 7000, stall: 20_000, idle: 100_000, rest: 5 * 60_000 };
const URL_ = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=';
interface Msg { setupComplete?: object; goAway?: object; serverContent?: { modelTurn?: { parts?: { inlineData?: { data: string } }[] }; turnComplete?: boolean } }
export function reader(d: { pass: () => Promise<Pass>; open: (url: string) => Socket; speaker: () => Speaker; spare: (t: string) => void; voice: () => string; clock?: () => number }) {
  const clock = d.clock ?? Date.now, timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
  let q: string[] = [], cur: string | null = null, ws: Socket | null = null, ready = false, sound = false, over = false, leaving = false, voice = '', badTill = 0, sp: Speaker | null = null;
  const after = (k: string, ms: number, f: () => void) => { clearTimeout(timers[k]); timers[k] = setTimeout(f, ms); }, off = () => { for (const k of Object.keys(timers)) clearTimeout(timers[k]); };
  const shut = () => { const w = ws; ws = null; ready = leaving = false; try { w?.close(1000, 'done'); } catch { /* already closed */ } };
  const speaker = () => { if (!sp) { sp = d.speaker(); sp.onIdle(() => { if (cur && over) next(); }); } return sp; };
  const next = () => { off(); cur = null; if (leaving) shut(); if (q.length) go(); else after('idle', READ.idle, shut); };
  const fail = () => { const t = cur, heard = sound; off(); shut(); cur = null; badTill = clock() + READ.rest; if (t && !heard) d.spare(t); if (q.length) go(); };
  const ask = () => ws?.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: cur }] }], turnComplete: true } }));
  const connect = async () => {
    const hold = {} as Socket; ws = hold; voice = d.voice();
    const p = await d.pass().catch(() => null);
    if (ws !== hold) return;
    if (!p) { fail(); return; }
    const w = ws = d.open(URL_ + encodeURIComponent(p.token));
    w.onopen = () => w.send(JSON.stringify({ setup: p.setup }));
    let line = Promise.resolve();   // pieces can arrive as Blobs; keep their order
    w.onmessage = ((e: { data: string | Blob }) => { line = line.then(async () => { const t = typeof e.data === 'string' ? e.data : await e.data.text(); if (ws === w) hear(JSON.parse(t) as Msg); }).catch(() => undefined); }) as Socket['onmessage'];
    w.onclose = () => { if (ws !== w) return; ws = null; ready = false; if (cur && !over) fail(); };
  };
  const hear = (m: Msg) => {
    if (m.setupComplete) { ready = true; if (cur) ask(); }
    if (m.goAway) leaving = true;
    if (!cur) return;
    for (const p of m.serverContent?.modelTurn?.parts ?? []) if (p.inlineData?.data) { sound = true; clearTimeout(timers.late); after('stall', READ.stall, fail); speaker().play(p.inlineData.data); }
    if (m.serverContent?.turnComplete) { if (!sound) { fail(); return; } clearTimeout(timers.stall); over = true; if (!speaker().busy()) next(); }
  };
  const go = () => {
    if (cur || !q.length) return;
    if (clock() < badTill) { q.forEach(d.spare); q = []; return; }
    clearTimeout(timers.idle); cur = q.shift()!; sound = over = false;
    if (ws && voice !== d.voice()) shut();
    after('late', READ.late, fail);
    if (ready) ask(); else if (!ws) void connect();
  };
  return { say: (t: string) => { q.push(t); go(); }, stop: () => { q = []; cur = null; off(); sp?.stop(); shut(); } };
}

const pass = async (): Promise<Pass> => {
  const r = await fetch('/api/admin/chart/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...savedVoice(), read: true }), signal: AbortSignal.timeout(READ.late) }), j = await r.json();
  if (!r.ok || !j?.token) throw new Error('google');
  return j as Pass;
};
let one: ReturnType<typeof reader> | null = null;
/** Says it in Baxtor's own voice, or the computer's when that can't be had. */
export function sayAloud(text: string) {
  one ??= reader({ pass, open: u => new WebSocket(u) as never, speaker: browserSpeaker, spare: t => speakMac(t, savedVoice().accent), voice: () => JSON.stringify(savedVoice()) });
  one.say(text);
}
export const hush = () => { one?.stop(); hushMac(); };
