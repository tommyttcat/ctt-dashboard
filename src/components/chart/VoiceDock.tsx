'use client';

/* components/chart/VoiceDock.tsx — talk to TapeDeck (owner, 2 Jan 2027: "a Baxtor / ultron setup … so I can interact via voice"). Hold Space or the
 * Talk button, speak, let go, or turn on Say “Baxtor” and use no keys (lib/voice/wake: the name is listened for on this computer only); it answers aloud and in a small box. What it can look up and do: lib/voice/skills (market data only; never the account,
 * never an order). It sees the screen only while the owner shares it (lib/voice/eye), draws on BaxtorBoard, and can be worked from the iPad (/tapedeck/remote). Alerts aloud uses the computer's own voice and sends nothing anywhere. Desktop only. */

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { subscribeCards, subscribeData, type CardList } from '@/lib/cardsBus';
import { FIXTURE_LISTS } from './Watchlists';
import { useDesk } from '@/lib/chart/deskFeed';
import { CONTROL_NAME } from '@/components/chart/ControlRead';
import { subscribeControl } from '@/lib/chart/controlFeed';
import { fetchPlan } from '@/lib/planResult';
import { etDayKey, getEstDateInfo, parseEtDateTime } from '@/lib/summary/insights';
import { browserMic, browserSpeaker, listMics, openEar, saveMic, savedMic } from '@/lib/voice/audio';
import { PAD_MIC, onIpad, waitForPad, type PadAsk, type PadLink } from './padMic';
import BaxtorBoard from './BaxtorBoard';
import type { Board } from '@/lib/voice/board';
import { openEye, type Eye } from '@/lib/voice/eye';
import { alertWords, dueSoon, hush, speak } from '@/lib/voice/aloud';
import { browserMemory } from '@/lib/voice/memory';
import { VoiceSession, WORDS, type Mic, type Pass, type VoiceState } from '@/lib/voice/session';
import { ACCENTS, VOICES, pickOf, savedVoice, saveVoice, type VoicePick } from '@/lib/voice/voices';
import { runSkill, type VoiceDeps, type VoicePage, type VoiceTf, type Want } from '@/lib/voice/skills';
import { getPack, packState, wakeListener } from '@/lib/voice/wake';
import type { AlertHit } from './AlertToasts';
import { browserTasks } from '@/lib/voice/tasks';
import { findPics } from '@/lib/voice/pictures';
import { linkToApp } from '@/lib/voice/tapeLink';
import { nativePort, type NativeApp } from '@/lib/voice/native';
import { put, type Panel } from '@/lib/voice/board';
import { FIXTURE, type KeyEvents } from './TodayEvents';

const ALOUD = 'ctt_voice_alerts', WAKE = 'ctt_voice_wake', BEFORE = 15;   // BEFORE: 1.5 s kept in the page, so "Baxtor, how's the market" in one breath is heard whole
const LABEL = { off: '', connecting: 'Connecting…', listening: 'Listening…', thinking: 'Looking…', speaking: 'Speaking', ready: '', open: 'Go ahead…' } as const;

function wordOf(s: string): string | null {
  let w: string | null = null;
  subscribeControl(s, c => { if (c.verdict && c.today && !c.stale) w = CONTROL_NAME[c.verdict.side]; })();
  return w;
}
async function getPass(): Promise<Pass> {
  const r = await fetch('/api/admin/chart/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(savedVoice()), signal: AbortSignal.timeout(15_000) }).catch(() => null), j = await r?.json().catch(() => null);
  if (!r?.ok || !j?.token) throw new Error(j?.error || 'google');
  return j as Pass;
}

const NEVER = () => () => undefined;

const GOOGLE_SAYS: Record<string, string> = { ok: 'Gmail, Calendar and Drive are connected. Ask “Baxtor, any new email?”', again: 'That sign-in ran out. Open Memory and click Connect again.', declined: 'Google sign-in was cancelled.', scopes: 'Google did not give access to everything. Connect again and tick every box on Google’s page.', failed: 'Google sign-in did not finish. Try Connect again.' };
const GOOGLE_ERR: Record<string, string> = { 'no-client': 'Gmail is not set up yet', 'not-connected': 'Gmail and Calendar are not connected. Open Memory and click Connect', reconnect: 'Google needs the user to connect again, from Memory', more: 'Deleting email and reading Drive were added after the user connected Google. They need to open Memory and click Allow more, once', 'drive-off': 'The Google Drive API is not switched on yet in the user\'s Google project' };
async function askGoogle(body: object): Promise<Record<string, unknown>> {
  const r = await fetch('/api/admin/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }), j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(GOOGLE_ERR[j?.error] ?? 'Google could not be read right now');
  return j;
}
async function getHeadlines(body: object): Promise<unknown> {
  const r = await fetch('/api/admin/gnews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error('Google News could not be read right now');
  return r.json();
}
/** Baxtor's voice and accent. Changing either says hello in the new one. */
function VoiceRow({ onPick }: { onPick: () => void }) {
  const [v, setV] = useState(savedVoice), pick = (x: Partial<VoicePick>) => { const n = pickOf({ ...v, ...x }); setV(n); saveVoice(n); onPick(); };
  const box = 'h-7 min-w-0 flex-1 rounded-md border border-[var(--line2)] bg-[var(--panel)] px-1 text-[var(--text)]';
  return (
    <div data-voice-pick className="mt-2 flex items-center gap-2"><span>Voice</span>
      <select aria-label="Voice" value={v.voice} onChange={e => pick({ voice: e.target.value as VoicePick['voice'] })} className={box}>{Object.entries(VOICES).map(([k, d]) => <option key={k} value={k}>{k}, {d}</option>)}</select>
      <select aria-label="Accent" value={v.accent} onChange={e => pick({ accent: e.target.value as VoicePick['accent'] })} className={box}>{Object.entries(ACCENTS).map(([k, d]) => <option key={k} value={k}>{d}</option>)}</select>
    </div>
  );
}
/** Connect or disconnect the owner's Gmail and Calendar. */
function GoogleRow() {
  const [s, setS] = useState<{ configured?: boolean; email?: string | null; full?: boolean } | null>(null);
  useEffect(() => { let on = true; askGoogle({ what: 'status' }).then(j => { if (on) setS(j); }, () => undefined); return () => { on = false; }; }, []);
  if (!s) return null;
  const connect = <a href="/api/admin/google/login" onClick={e => { const n = nativePort(); if (n) { e.preventDefault(); n.postMessage({ do: 'open', url: '/api/admin/google/login' }); } }} title="Opens Google’s own sign-in page. Baxtor can read all three, and move email to the Trash after you say yes. It never sends. What it reads goes to Google’s free AI tier" className="text-[var(--accent)]">{s.email ? 'Allow more' : 'Connect'}</a>;
  return (
    <div data-voice-google className="mt-2 flex items-center gap-3"><span className="min-w-0 flex-1 truncate">{s.email && !s.full ? 'Gmail and Calendar' : 'Gmail, Calendar and Drive'} <span className="text-[var(--muted)]">{s.email ? `connected: ${s.email}` : s.configured ? 'not connected' : 'not set up yet'}</span></span>
      {s.email && !s.full && connect}
      {s.email ? <button type="button" onClick={() => void askGoogle({ what: 'disconnect' }).then(() => setS({ configured: true, email: null }), () => undefined)} className="text-[var(--muted)] hover:text-[var(--text)]">Disconnect</button> : s.configured && connect}
    </div>
  );
}

/** What Baxtor keeps, in plain sight and removable. */
function MemoryList({ onVoice }: { onVoice: () => void }) {
  const m = useSyncExternalStore(browserMemory.subscribe, browserMemory.get, browserMemory.get), x = 'ml-2 h-6 w-6 shrink-0 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]', h = 'mt-2 text-[12px] text-[var(--muted)]';
  return (
    <div data-voice-memory className="mt-2 max-h-[260px] overflow-y-auto border-t border-[var(--line)] pt-1">
      <VoiceRow onPick={onVoice} />
      <GoogleRow />
      <h4 className={h}>Routines, by name</h4>
      {browserMemory.all().map(r => <div key={r.name} className="flex items-start" title={r.steps}><span className="min-w-0 flex-1 truncate"><b className="font-semibold">{r.name}</b> <span className="text-[var(--muted)]">{r.steps}</span></span>{r.own && <button type="button" onClick={() => browserMemory.dropRoutine(r.name)} aria-label={`Delete ${r.name}`} className={x}>×</button>}</div>)}
      <h4 className={h}>Remembered</h4>
      {m.notes.length ? m.notes.map(n => <div key={n.id} className="flex items-start"><span className="min-w-0 flex-1">{n.text}</span><button type="button" onClick={() => browserMemory.dropNote(n.id)} aria-label="Forget this" className={x}>×</button></div>) : <p className="text-[var(--muted)]">Nothing yet. Say “Baxtor, remember that…”</p>}
      <div className="mt-2 flex items-center text-[12px] text-[var(--muted)]"><span>{m.talk.length} recent question{m.talk.length === 1 ? '' : 's'} kept for 14 days, on this computer</span>{m.talk.length > 0 && <button type="button" onClick={browserMemory.clearTalk} className="ml-auto hover:text-[var(--text)]">Clear</button>}</div>
    </div>
  );
}

/** What the app's window draws from. */
export interface Stage { st: VoiceState; quiet: boolean; listening: boolean; label: string; board: Board | null; draw: (b: Board | null) => void; drop: (id: number) => void; tasks: () => void; ask: (q: string) => void; talk: () => void; stop: () => void; sees: boolean; toggleEye: () => void; mem: boolean; toggleMem: () => void; says: React.ReactNode; pad: PadState | null }
/** The iPad as the app's microphone, in the two or three words its window shows. null: another microphone is in use. */
export type PadState = 'on' | 'waiting' | 'failed' | 'silent';
const BOARD = 'baxtor_board_v1';
export interface VoiceDockProps {
  symbol: string; timeframe: string; page: VoicePage; flow: boolean; hits: AlertHit[]; fixture: boolean; light: boolean;
  /** The Baxtor Mac app: its ears and eyes, what to load before a skill runs, and its own window in place of the bar. undefined: this is TapeDeck. */
  app?: NativeApp | null; ready?: (w: Want) => Promise<void>; stage?: React.ComponentType<{ s: Stage }>; onIdle?: (idle: boolean) => void;
  onChart: (s: string | null, tf: VoiceTf | null) => void; onPage: (p: VoicePage) => void; onPlan: (s: string) => void; onFlow: (on: boolean) => void;
}

export default function VoiceDock(props: VoiceDockProps) {
  const { hits, fixture } = props, desk = useDesk().data;
  const [st, setSt] = useState<VoiceState>({ phase: 'off', heard: '', said: '', error: null });
  const [open, setOpen] = useState(false), [aloud, setAloud] = useState(false), [wake, setWake] = useState<'off' | 'getting' | 'on'>('off'), [note, setNote] = useState(''), [mem, setMem] = useState(false), [check, setCheck] = useState(false), [hears, setHears] = useState(''), [mics, setMics] = useState<{ all: string[]; now: string }>({ all: [], now: '' }), [silent, setSilent] = useState(false), [again, setAgain] = useState(0), [padWait, setPadWait] = useState<false | 'wait' | 'auto' | 'failed'>(false);
  const isPad = useSyncExternalStore(NEVER, onIpad, () => false), [board, setBoard] = useState<Board | null>(null), boardRef = useRef<Board | null>(null), [sees, setSees] = useState(false), eye = useRef<Eye | null>(null), padLink = useRef<PadLink | null>(null);
  const own = !!props.stage, app = props.app ?? null, appRef = useRef(app), [appOn, setAppOn] = useState(false), toApp = useRef<ReturnType<typeof linkToApp> | null>(null), picture = useRef<string | null>(null);
  const draw = useCallback((b: Board | null) => { boardRef.current = b && b.panels.length ? b : null; setBoard(boardRef.current); if (own) try { localStorage.setItem(BOARD, JSON.stringify(boardRef.current)); } catch { /* storage off */ } }, [own]);   // check: just turned on, so the box stays and shows what it hears until the name works once
  const now = useRef({ props, desk, events: null as KeyEvents | null, lists: [] as CardList[], tiles: null as string | null }), session = useRef<VoiceSession | null>(null);
  useEffect(() => { now.current.props = props; now.current.desk = desk; appRef.current = app; });
  /* The app's board is still there after a restart. */
  useEffect(() => { if (!own) return; try { const b = JSON.parse(localStorage.getItem(BOARD) || 'null') as Board | null; if (b?.panels?.length && b.slots) { boardRef.current = b; setBoard(b); } } catch { /* start empty */ } }, [own]);   // eslint-disable-line react-hooks/set-state-in-effect -- read once, after the server's markup
  /* TapeDeck beside the app: Baxtor talks from the app only, and works this page's charts. Holding Space here still works; the app hears it. */
  useEffect(() => {
    if (own || onIpad() || window.innerWidth < 768) return;
    const l = toApp.current = linkToApp({ onState: setAppOn, onAsk: a => { const p = now.current.props; if (a.do === 'chart') p.onChart(a.s, a.tf); else if (a.do === 'page') p.onPage(a.page); else if (a.do === 'plan') p.onPlan(a.s); else p.onFlow(a.on); } });
    return () => { l.stop(); toApp.current = null; };
  }, [own]);
  useEffect(() => { if (appOn) toApp.current?.send({ t: 'state', symbol: props.symbol, timeframe: props.timeframe, page: props.page, flow: props.flow }); }, [appOn, props.symbol, props.timeframe, props.page, props.flow]);
  /* The lists and the scorecard as the page already holds them: nothing extra is fetched. */
  useEffect(() => { if (fixture) { now.current.lists = FIXTURE_LISTS; return; } return subscribeCards(l => { now.current.lists = l; }); }, [fixture]);
  useEffect(() => subscribeData<string>('scoreTiles', t => { now.current.tiles = t; }), []);
  useEffect(() => { if (fixture) { now.current.events = FIXTURE; return; } return subscribeData<KeyEvents>('keyEvents', e => { now.current.events = e; }); }, [fixture]);

  /* Back from Google's sign-in page. */
  useEffect(() => { const u = new URL(location.href), g = u.searchParams.get('google'); if (!g) return; u.searchParams.delete('google'); history.replaceState(history.state, '', u); if (GOOGLE_SAYS[g]) { setNote(GOOGLE_SAYS[g]); setOpen(true); } }, []);   // eslint-disable-line react-hooks/set-state-in-effect -- read once from the address

  /* While "Baxtor" is on, its open microphone serves the Space key too: one mic, opened once. */
  const autoPad = useRef(false);   // the computer's mic gave pure silence (a MacBook with its lid shut) and the owner chose none: use the iPad without being asked
  const talkRef = useRef<(() => VoiceSession) | null>(null);
  const onAsk = useRef<(a: PadAsk) => void>(() => undefined), [linked, setLinked] = useState(0);
  useEffect(() => { onAsk.current = a => {
    if (a.do === 'talk') { hush(); setNote(''); setCheck(false); talkRef.current?.().converse([]); }
    else if (a.do === 'stop') session.current?.end();
    else if (a.do === 'clear') draw(null);
    else if (a.do === 'page') now.current.props.onPage(a.page);
    else { hush(); setNote(''); setCheck(false); setOpen(true); talkRef.current?.().ask(`Run my ${a.name} routine.`); }
  }; }, [draw]);
  const earMic = useRef<Awaited<ReturnType<typeof openEar>>>(null), tap = useRef<((b: string) => void) | null>(null), bar = useRef<HTMLSpanElement>(null);
  const talk = useCallback((): VoiceSession => {
    if (!session.current) {
      const p = () => now.current.props;
      const deps: VoiceDeps = {
        get: async path => { const r = await fetch(path, { signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error('That could not be read right now'); return r.json(); },
        desk: () => now.current.desk, events: () => now.current.events, lists: () => now.current.lists, tiles: () => now.current.tiles,
        chart: () => ({ symbol: p().symbol, timeframe: p().timeframe, page: p().page, flow: p().flow }),
        word: wordOf, plan: s => fetchPlan(s, p().fixture),
        showChart: (s, tf) => p().onChart(s, tf), openPage: x => p().onPage(x), openPlan: s => p().onPlan(s), setFlow: on => p().onFlow(on), memory: browserMemory, board: () => boardRef.current, setBoard: draw, google: askGoogle, mac: appRef.current ? a => appRef.current!.mac(a) : undefined, headlines: getHeadlines, turn: () => session.current?.turns ?? 0, heard: () => session.current?.heard ?? '', tasks: browserTasks, pictures: findPics, ready: now.current.props.ready,
      };
      const solo = browserMic();
      const mic: Mic = { rate: () => earMic.current?.rate ?? solo.rate(), stop: () => { tap.current = null; solo.stop(); }, start: async on => { if (earMic.current) tap.current = on; else await solo.start(on); } };
      session.current = new VoiceSession({
        pass: getPass, open: url => new WebSocket(url) as never, mic, speaker: browserSpeaker(), skill: (n, a) => runSkill(n, a, deps), done: browserMemory.heard, eye: () => (appRef.current ? picture.current : eye.current?.shot() ?? null),
        on: s => { setSt(s); if (s.error || s.phase === 'listening' || s.phase === 'connecting') setOpen(true); },
      });
    }
    return session.current;
  }, [draw]);
  useEffect(() => { talkRef.current = talk; }, [talk]);
  const appOnRef = useRef(false); useEffect(() => { appOnRef.current = appOn; if (appOn) { session.current?.end(); setOpen(false); } }, [appOn]);   // eslint-disable-line react-hooks/set-state-in-effect -- the app takes over
  const newVoice = useCallback(() => { session.current?.end(); session.current = null; hush(); setNote(''); setCheck(false); talk().ask('Say hello in your new voice, in one short sentence.'); }, [talk]);   // the voice is fixed when a talk starts, so this starts a new one
  const press = useCallback(() => { if (appOnRef.current) { toApp.current?.send({ t: 'press' }); return; } hush(); setNote(''); talk().press(); }, [talk]);
  const release = useCallback(() => { if (appOnRef.current) toApp.current?.send({ t: 'release' }); else session.current?.release(); }, []);
  useEffect(() => app?.onTape(m => { if (m.t === 'press') press(); else if (m.t === 'release') release(); }), [app, press, release]);
  useEffect(() => () => { session.current?.end(); session.current = null; hush(); }, []);

  /* Hold Space (owner, 2 Jan 2027). Taken ahead of everything else on the page, both down and up: Space would otherwise click the button used last,
     which can be Buy. Never while typing in a text box. Enter still presses a focused button. */
  useEffect(() => {
    let mine = false;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) && el.dataset.hotkeys !== 'pass') return;
      e.preventDefault(); e.stopPropagation();
      mine = true;
      if (!e.repeat) press();
    };
    const up = (e: KeyboardEvent) => { if (e.code !== 'Space' || !mine) return; mine = false; e.preventDefault(); e.stopPropagation(); release(); };
    window.addEventListener('keydown', down, true); window.addEventListener('keyup', up, true); window.addEventListener('blur', release); document.addEventListener('visibilitychange', release);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', release); document.removeEventListener('visibilitychange', release); };
  }, [press, release]);

  // ---- "Baxtor" ----
  const ear = useRef<ReturnType<typeof wakeListener> | null>(null), waiting = st.phase === 'off' || st.phase === 'ready', waitingRef = useRef(waiting);
  useEffect(() => { waitingRef.current = waiting; if (waiting) ear.current?.listen(); else ear.current?.pause(); }, [waiting, st]);   // st too: an answer that fails at once never leaves `waiting`, and the ear must still open again
  const wakeOff = useCallback((why?: string) => { setWake('off'); setCheck(false); setHears(''); localStorage.setItem(WAKE, '0'); if (why) { setNote(why); setOpen(true); } }, []);
  useEffect(() => { if (app) setWake('on'); }, [app]);   // eslint-disable-line react-hooks/set-state-in-effect -- the app always listens; nothing to turn on
  useEffect(() => { void (async () => { if (own || localStorage.getItem(WAKE) !== '1') return; if ((await packState()) === 'ready') setWake('on'); else { setNote('“Baxtor” is not listening yet. Click Turn on “Baxtor” to finish setting it up.'); setOpen(true); } })(); }, [own]);
  useEffect(() => {
    if (wake !== 'on' || appOn) return;
    let alive = true, mic: Awaited<ReturnType<typeof openEar>> = null, pad: PadLink | null = null, free = () => undefined as void, retry: ReturnType<typeof setTimeout> | undefined;
    const ring: string[] = [];
    let hush0 = 0;
    const go = async () => {
      if (savedMic() === PAD_MIC || (autoPad.current && !savedMic())) {
        setSilent(false); setPadWait(savedMic() ? 'wait' : 'auto'); setMics({ all: [...await listMics(), PAD_MIC], now: PAD_MIC });
        pad = await waitForPad(() => alive, () => setAgain(n => n + 1), () => { setPadWait('failed'); setOpen(true); }, x => onAsk.current(x));
        if (!pad || !alive) { pad?.stop(); return; }
        padLink.current = pad; setLinked(n => n + 1); setPadWait(false); if (!own) setNote('Your iPad is connected. Say “Baxtor” or tap Talk on it.');
      }
      try { mic = await openEar(p => {
        ring.push(p.data); if (ring.length > BEFORE) ring.shift();
        tap.current?.(p.data); session.current?.feed(p); if (waitingRef.current) app?.hear(p);
        if (bar.current) bar.current.style.width = `${Math.min(100, Math.round(Math.sqrt(p.level) * 220))}%`;
        hush0 = p.level < 0.0004 ? hush0 + 1 : 0;   // a live mic in a quiet room still gives more than this
        if (hush0 === 40) { if (!pad && !savedMic()) { autoPad.current = true; if (!own) { setOpen(true); setCheck(true); } setAgain(n => n + 1); } else setSilent(true); } else if (!hush0) setSilent(false);
      }, () => alive, pad?.stream); }
      catch (e) { if (alive && own) { if (!pad && !savedMic()) { autoPad.current = true; setAgain(n => n + 1); } else { setNote(WORDS.stuck); retry = setTimeout(() => setAgain(n => n + 1), 20_000); } } else if (alive) wakeOff((e as Error)?.message === 'stuck' ? WORDS.stuck : 'The microphone is blocked. Allow it from the icon beside the web address.'); return; }
      if (!mic || !alive) return;
      earMic.current = mic; setSilent(false); setMics({ all: [...await listMics(), PAD_MIC], now: pad ? PAD_MIC : mic.track.label.replace(/^default - /i, '') });
      if (!alive) return;
      mic.track.onended = () => { if (alive && own) setAgain(n => n + 1); else if (alive) wakeOff('The microphone was unplugged. Turn “Baxtor” on again.'); };
      ear.current = app ? app.listener({ onHeard: t => setHears(t.slice(-80)), onName: () => { hush(); setNote(''); setCheck(false); setHears(''); talk().converse(ring); } }) : wakeListener({ track: mic.track, onHeard: t => setHears(t.slice(-80)), onName: () => { hush(); setNote(''); setCheck(false); setHears(''); talk().converse(ring); }, onDead: why => { if (pad) setNote('Chrome stopped listening for the name. Tap Talk on the iPad.'); else wakeOff(`Chrome stopped listening for the name (${why}). Turn it on again, or hold Space.`); } });
      if (waitingRef.current) ear.current.listen();
    };
    /* One TapeDeck tab listens, so two never answer at once; the next takes over when it closes. */
    if (navigator.locks) navigator.locks.request('ctt-wake', () => { if (!alive) return; void go(); return new Promise<void>(r => { free = () => r(); }); }).catch(() => undefined);
    else void go();
    return () => { alive = false; clearTimeout(retry); free(); ear.current?.stop(); ear.current = null; earMic.current = null; mic?.stop(); pad?.stop(); padLink.current = null; setPadWait(false); };
  }, [wake, talk, wakeOff, again, app, own, appOn]);
  const toggleWake = async () => {
    if (wake !== 'off') { wakeOff(); return; }
    setNote('');
    const pack = await packState();
    if (pack === 'none') { wakeOff('This browser can’t listen for the name on your computer alone, so it stays off. Hold Space instead.'); return; }
    setWake('getting'); localStorage.setItem(WAKE, '1'); setOpen(true);
    if (pack === 'needed') setNote('Chrome is downloading its English speech pack. Keep TapeDeck open; this only happens once.');
    /* Asked every time: Chrome answers at once when the pack is here, and needs it once per site before it says so. */
    const got = await getPack();
    if (got !== 'ready') { wakeOff(got === 'refused' ? 'Chrome would not download its speech pack. Restart Chrome, then try again. Holding Space still works.' : 'The speech pack is taking too long. Check your connection and try again. Holding Space still works.'); return; }
    setHears(''); setCheck(true); setWake('on'); setNote('Listening. Say “Baxtor” now to test it.'); setOpen(true);
  };
  /* The iPad's taps, and what it shows. */
  const mem0 = useSyncExternalStore(browserMemory.subscribe, browserMemory.get, browserMemory.get);
  useEffect(() => { padLink.current?.tell({ ...st, page: props.page, board: !!board, routines: browserMemory.all().map(r => r.name) }); }, [st, props.page, board, linked, mem0]);
  /* Chrome asks what to share every time, so a click here can never share by surprise. */
  const toggleEye = async () => {
    if (app) { const on = !sees; setSees(on); if (!on) { picture.current = null; return; } const d = picture.current = await app.shot(); if (!d) { setSees(false); setNote('Baxtor can’t see the screen yet. In System Settings, Privacy & Security, turn Baxtor on under Screen & System Audio Recording, then reopen it.'); } return; }
    if (eye.current) { eye.current.stop(); eye.current = null; setSees(false); return; }
    try { eye.current = await openEye(() => { eye.current = null; setSees(false); }); setSees(true); setNote('Baxtor now gets a picture of what you shared with each question you speak. That can include your positions and account, and it goes to Google.'); setOpen(true); }
    catch { setSees(false); }   // the owner closed Chrome's window
  };
  useEffect(() => () => eye.current?.stop(), []);
  useEffect(() => { if (app && sees && st.phase === 'listening') void app.shot().then(d => { picture.current = d; }); }, [app, sees, st.phase]);   // taken as you start to speak
  useEffect(() => { now.current.props.onIdle?.(waiting); app?.busy(!waiting); }, [app, waiting]);
  /* The squawk drops low during a conversation, so it is not taken for the owner, and comes back after. */
  useEffect(() => {
    if (waiting) return;
    const a = document.getElementById('ctt-squawk-audio') as HTMLAudioElement | null, was = a?.volume ?? 1;
    if (!a) return;
    a.volume = was * 0.1;
    return () => { a.volume = was; };
  }, [waiting]);

  /* The box goes away by itself a while after the answer. */
  const quiet = st.phase === 'off' || st.phase === 'ready';
  useEffect(() => { if (!open || !quiet || mem || check || wake === 'getting') return; const t = setTimeout(() => setOpen(false), 15_000); return () => clearTimeout(t); }, [open, quiet, st, mem, check, wake]);

  // ---- alerts aloud ----
  useEffect(() => { setAloud(localStorage.getItem(ALOUD) === '1'); }, []);   // eslint-disable-line react-hooks/set-state-in-effect -- read once, after the server's markup
  const seen = useRef<Set<string> | null>(null), busy = useRef(false);
  useEffect(() => { busy.current = !quiet; }, [quiet]);
  useEffect(() => {
    const fresh = seen.current ? hits.filter(h => !seen.current!.has(h.id)) : [];   // what was already listed is not news
    seen.current = new Set([...(seen.current ?? []), ...hits.map(h => h.id)]);
    if (aloud && !busy.current) for (const h of fresh.slice(0, 3).reverse()) speak(alertWords(h));
  }, [hits, aloud]);
  useEffect(() => {
    if (!aloud) return;
    const told = new Set<string>();
    const look = () => {
      const et = getEstDateInfo();
      for (const e of dueSoon((now.current.events?.econ ?? []).map(x => ({ ...x, ...parseEtDateTime(x.date) })), etDayKey(0), et.getHours() * 60 + et.getMinutes())) {
        if (told.has(e.event) || busy.current) continue;
        told.add(e.event); speak(`${e.event} in ${e.minutes! - (et.getHours() * 60 + et.getMinutes())} minutes`);
      }
    };
    look();
    const t = setInterval(look, 30_000);   // in the browser only: no requests
    return () => clearInterval(t);
  }, [aloud]);
  const toggle = () => { const on = !aloud; setAloud(on); localStorage.setItem(ALOUD, on ? '1' : '0'); if (on) speak('Alerts on'); else hush(); };

  const says = (
    <>
      {st.heard && <p className="mt-1 text-[var(--muted)]">{st.heard}</p>}
      {st.said && <p className="mt-1 max-h-[180px] overflow-y-auto text-[var(--text)]">{st.said}</p>}
      {(note || (padWait && !own)) && <p className="mt-1 text-[var(--text)]">{own ? note : padWait === 'failed' ? 'The iPad answered but the two could not connect. Put both on the same Wi-Fi and turn off any VPN. Still trying.' : padWait ? `${padWait === 'auto' ? 'No sound from this computer’s microphone (a MacBook’s is off while its lid is shut), so Baxtor will use your iPad. ' : ''}On the iPad, open ${location.host}/tapedeck/remote and tap Connect.` : note}</p>}
      {check && !padWait && <p data-voice-hears className="mt-1 text-[var(--muted)]">{hears ? `I’m hearing: “${hears}”` : 'I haven’t heard anything yet.'}</p>}
      {wake === 'on' && mics.now && (check || mem || (silent && !(own && mics.now === PAD_MIC))) && (
        <div data-voice-mic className="mt-2 flex items-center gap-2 text-[12px] text-[var(--muted)]">
          <select aria-label="Microphone" value={mics.now} onChange={e => { saveMic(e.target.value); setNote('Listening. Say “Baxtor” now to test it.'); setCheck(true); setHears(''); setAgain(n => n + 1); }} className="h-7 min-w-0 flex-1 rounded-md border border-[var(--line2)] bg-[var(--panel)] px-1 text-[var(--text)]">
            {[...new Set([mics.now, ...mics.all])].map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <span aria-hidden className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--line2)]"><span ref={bar} className="block h-full bg-[var(--up)]" style={{ width: 0 }} /></span>
        </div>
      )}
      {wake === 'on' && silent && !(own && mics.now === PAD_MIC) && <p className="mt-1 text-[var(--warn)]">{mics.now === PAD_MIC ? 'No sound is coming from your iPad. Keep the Baxtor page open on it, or tap Connect there again.' : 'No sound is coming from this microphone. A MacBook’s own mic is off while its lid is shut. Open the lid or choose another one.'}</p>}
      {st.error && !note && <p className="mt-1 text-[var(--warn)]">{st.error}</p>}
      {mem && <MemoryList onVoice={newVoice} />}
    </>
  );
  const drop = (id: number) => { if (board) draw({ ...board, panels: board.panels.filter((x: Panel) => x.id !== id) }); };
  const openTasks = useCallback(() => { const b = boardRef.current; if (!b?.panels.some(x => x.kind === 'tasks')) draw(put(b, { kind: 'tasks', title: 'To do', at: Date.now() }, true)); }, [draw]);
  const live = st.phase === 'listening', cls = (on: boolean) => `px-1.5 h-5 rounded text-[11px] ${on ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`;
  const Own = props.stage;
  if (Own) return <Own s={{
    st, quiet, board, draw, drop, sees, mem, says, pad: wake !== 'on' ? null : padWait === 'failed' ? 'failed' : padWait ? 'waiting' : mics.now !== PAD_MIC ? null : silent ? 'silent' : 'on', listening: wake === 'on' && !padWait, label: LABEL[st.phase] || (padWait ? 'Ask Baxtor' : wake === 'on' ? 'Say “Baxtor”, or type here' : 'Hold Space to talk, or type here'),
    tasks: openTasks, ask: q => { hush(); setNote(''); setCheck(false); talk().ask(q); }, talk: () => { hush(); setNote(''); talk().converse([]); }, stop: () => session.current?.end(), toggleEye: () => void toggleEye(), toggleMem: () => setMem(m => !m),
  }} />;
  if (appOn) return <span className="hidden shrink-0 items-center md:flex" data-voice="app"><span className="px-1.5 text-[11px] text-[var(--muted)]" title="Baxtor is running in its own app and can work this chart. Say its name, or hold Space here">Baxtor app linked</span><button type="button" aria-pressed={aloud} onClick={toggle} className={`h-5 rounded px-1.5 text-[11px] ${aloud ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>Alerts aloud</button></span>;
  return (
    <>
      <span className="hidden md:flex shrink-0 items-center gap-0.5 whitespace-nowrap" data-voice={st.phase}>
        <button type="button" aria-pressed={!quiet} className={`${cls(!quiet)} touch-none select-none`}
          title="Hold this button or the space bar, speak, then let go. It looks things up in TapeDeck and can change the chart. It never places orders, and sees your account only if you share your screen. Your voice goes to Google."
          onPointerDown={e => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); press(); }} onPointerUp={release} onPointerCancel={release} onContextMenu={e => e.preventDefault()}>
          {LABEL[st.phase] || 'Hold to talk'}
        </button>
        {isPad ? <a href="/tapedeck/remote" className={`${cls(false)} flex items-center`} title="Use this iPad to talk to Baxtor on your Mac">Baxtor remote</a> : <button type="button" aria-pressed={wake === 'on'} disabled={wake === 'getting'} onClick={() => void toggleWake()} className={cls(wake === 'on')}
          title="Say “Baxtor” and ask, no keys. The name is listened for on your computer only. Once it hears it, that moment of sound and what you say next go to Google until the conversation ends, 20 quiet seconds after an answer. The first time, Chrome downloads its English speech pack. The microphone stays on while this is on.">
          {wake === 'getting' ? 'Downloading…' : padWait ? 'Waiting for iPad mic' : wake === 'on' ? '“Baxtor” is listening' : 'Turn on “Baxtor”'}
        </button>}
        <button type="button" aria-pressed={aloud} onClick={toggle} className={cls(aloud)} title="Reads new price and Trading Desk alerts aloud, and warns 5 minutes before big economic events. Uses your computer’s own voice; nothing is sent anywhere">Alerts aloud</button>
        {!isPad && <button type="button" aria-pressed={sees} onClick={() => void toggleEye()} className={cls(sees)} title="Sends a picture of the tab or screen you choose to Google with each question you speak, so Baxtor can talk about what you are looking at. It can include your positions and account. Off until you press it, and off again when you refresh">{sees ? 'Baxtor can see your screen' : 'Share screen'}</button>}
        <button type="button" aria-pressed={open && mem} onClick={() => { const on = !(open && mem); setMem(on); setOpen(on); }} className={cls(open && mem)} title="Baxtor’s routines and what it remembers. Kept on this computer">Memory</button>
      </span>
      {board && <BaxtorBoard board={board} light={props.light} onClose={() => draw(null)} onDrop={drop} />}
      {open && (
        <section data-voice-box aria-live="polite" className="fixed bottom-9 left-1/2 z-50 w-[420px] max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-xl border border-[var(--line2)] bg-[var(--panel)] p-3 text-[13px] leading-[1.5] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)]">
          <div className="flex items-center gap-2 text-[12px] text-[var(--muted)]">
            <span aria-hidden className={`h-2 w-2 rounded-full ${live ? 'animate-pulse bg-[var(--down)]' : quiet ? 'bg-[var(--faint)]' : 'bg-[var(--accent)]'}`} />
            <span>{LABEL[st.phase] || (wake === 'on' ? 'Say “Baxtor” or hold Space' : 'Hold Space to talk')}</span>
            <button type="button" onClick={() => { session.current?.end(); setNote(''); setMem(false); setCheck(false); setOpen(false); }} aria-label="Close the voice assistant" className="ml-auto h-6 w-6 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]">×</button>
          </div>
          {says}
        </section>
      )}
    </>
  );
}
