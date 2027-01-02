'use client';

/* components/chart/SquawkControls.tsx — play / mute / volume for Benzinga Pro's Equity Squawk (owner, 2 Dec 2026).
 * Talks to the owner's own Chrome add-on (squawk-addon/), which presses the buttons on a Benzinga Pro tab they are
 * signed in to and plays the sound in THIS tab, so the Benzinga tab never needs a visit. Shows nothing unless the add-on answers. Messages stay inside the browser: no server calls, no login. */

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { baxtorReads, onBaxtorReads, setBaxtorReads, squawkLines, writeDown } from '@/lib/voice/squawkLog';
import { hearSquawk, serveSquawk, type PadState } from './squawkRelay';

type Reply = { id?: number; hello?: boolean; version?: string; state?: string; muted?: boolean; volume?: number; detail?: string; talking?: boolean; heardAt?: number | null; panel?: string; link?: string; a?: { total?: number } | null; b?: { total?: number } | null };
const NEED = [2, 2];   // the add-on version this page expects
const isOld = (v: string) => { const [a, b] = v.split('.').map(Number); return a < NEED[0] || (a === NEED[0] && (b || 0) < NEED[1]); };
const TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const NOTE: Record<string, string> = {
  'sign-in': 'Sign in to Benzinga Pro in its tab, then press play again',
  old: 'Refresh the CTT Squawk add-on at chrome://extensions, then reload this page',
  'reload-bz': 'Reload the Benzinga tab once, then press play again',
  reload: 'Reload this page: the squawk add-on was updated',
  loading: 'Benzinga is still loading — press play again in a moment',
  error: 'The squawk add-on could not reach Benzinga',
};
/** Problems fixed in the Benzinga tab: a short link beside the button opens it. The chart never jumps there by itself
 *  (2 Dec 2026: every press threw the owner to that tab, again and again). */
const FIX: Record<string, string> = { 'sign-in': 'Sign in to Benzinga', 'reload-bz': 'Reload the Benzinga tab' };

export default function SquawkControls({ onNote }: { onNote: (s: string) => void }) {
  const [on, setOn] = useState(false);        // the add-on is there
  const [ver, setVer] = useState('');
  const old = !!ver && isOld(ver);             // the add-on needs a refresh
  const [busy, setBusy] = useState(false);
  const [st, setSt] = useState<Reply>({});
  const seq = useRef(0);
  const waiting = useRef(new Map<number, (r: Reply) => void>());

  const ask = useCallback((cmd: string, value?: number, ms = 3000) => new Promise<Reply>(resolve => {
    const id = ++seq.current;
    const timer = setTimeout(() => { waiting.current.delete(id); resolve({ state: 'error' }); }, ms);
    waiting.current.set(id, r => { clearTimeout(timer); resolve(r); });
    window.postMessage({ source: 'ctt-squawk-page', id, cmd, value }, window.location.origin);
  }), []);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== window.location.origin || e.data?.source !== 'ctt-squawk-addon') return;
      const r = e.data as Reply;
      if (r.hello) { setOn(true); setVer(r.version ?? '1.0'); return; }
      const done = r.id != null ? waiting.current.get(r.id) : undefined;
      if (done) { waiting.current.delete(r.id as number); done(r); }
    };
    window.addEventListener('message', onMsg);
    window.postMessage({ source: 'ctt-squawk-page', cmd: 'hello' }, window.location.origin);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const live = st.state === 'playing';
  useEffect(() => {
    if (!on || old || busy) return;
    let alive = true;
    const look = () => ask('status').then(r => { if (alive && r.state !== 'error') setSt(r); });
    look();
    const id = setInterval(look, live ? 3000 : 10_000);   // inside the browser only
    return () => { alive = false; clearInterval(id); };
  }, [on, old, busy, live, ask]);

  /* Starts by itself on every load (owner, 3 Dec 2026: "when I refresh I have to reset it"). Chrome may hold the sound back
     until the page has had a click or a key: then the first one, anywhere, starts it. One chart tab only (the lock), so a second
     tab never takes the sound from the first; stop lasts until the next load. A test tab sets ctt_squawk_skip. */
  const [waiting4click, setWaiting4click] = useState(false);
  const auto = useRef(false);
  const noteRef = useRef(onNote);
  useEffect(() => { noteRef.current = onNote; });
  useEffect(() => {
    if (!on || old || auto.current) return;
    auto.current = true;
    try { if (sessionStorage.getItem('ctt_squawk_skip')) return; } catch { /* storage off */ }
    let tries = 0;
    const start = async () => {
      tries++;
      setWaiting4click(false); setBusy(true);
      const x = await ask('play', undefined, 60_000);
      setSt(x); setBusy(false);
      if (x.state === 'playing') return;
      if (x.detail?.startsWith('Squawk connected') && tries < 4) {   // the sound was held back
        setWaiting4click(true);
        const go = () => { window.removeEventListener('pointerdown', go, true); window.removeEventListener('keydown', go, true); start(); };
        window.addEventListener('pointerdown', go, true); window.addEventListener('keydown', go, true);
      } else if (x.state === 'loading' && tries < 4) setTimeout(start, 4000);
      else noteRef.current(x.detail || NOTE[x.state ?? ''] || 'Squawk did not start');
    };
    if (!navigator.locks) { start(); return; }
    navigator.locks.request('ctt-squawk', { ifAvailable: true }, lock => { if (!lock) return; start(); return new Promise(() => {}); }).catch(() => {});
  }, [on, old, ask]);

  /* While it plays here, an iPad with TapeDeck open can ask for the sound (squawkRelay). */
  const [pads, setPads] = useState(0);
  useEffect(() => {
    if (!live) return;
    return serveSquawk(() => ((document.getElementById('ctt-squawk-audio') as HTMLAudioElement | null)?.srcObject as MediaStream | null) ?? null, setPads);
  }, [live]);

  /* Silent by default: Baxtor says the headlines (owner, 2 Jan 2027). If he can't follow it, the original comes back rather than leaving nothing. */
  const reads = useSyncExternalStore(onBaxtorReads, baxtorReads, () => true), [canRead, setCanRead] = useState<boolean | null>(null), hide = live && reads && canRead !== false, hid = useRef(false);
  useEffect(() => {
    if (!live) { hid.current = false; return; }
    if (hide === hid.current && hide === !!st.muted) return;
    if (!hide && !hid.current) return;   // muted by something else: leave it
    hid.current = hide;
    ask(hide ? 'mute' : 'unmute').then(r => setSt(s => ({ ...s, ...r })));
  }, [live, hide, st.muted, ask]);
  /* Chrome can stop pulling in a live sound when its only player is muted (2 Dec 2026, the add-on's own page): a hidden muted video keeps it coming. */
  useEffect(() => {
    if (!hide) return;
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
    const follow = () => { const src = (document.getElementById('ctt-squawk-audio') as HTMLAudioElement | null)?.srcObject ?? null; if (v.srcObject !== src) { v.srcObject = src; if (src) void v.play().catch(() => undefined); } };
    document.body.append(v); follow();
    const t = setInterval(follow, 3000);   // in the browser only: a restarted squawk brings a new sound
    return () => { clearInterval(t); v.srcObject = null; v.remove(); };
  }, [hide]);
  /* Talking for 45 seconds with not a word caught: he can't hear it, so the original comes back until he does. */
  const deaf = useRef(0), talking = live && !!st.talking;
  useEffect(() => {
    if (!talking) return;
    const t = setInterval(() => { if (++deaf.current === 45) setCanRead(false); }, 1000);
    return () => clearInterval(t);
  }, [talking]);
  /* And it is written down here, so Baxtor can be asked what was said (lib/voice/squawkLog). On this computer only. */
  useEffect(() => {
    if (!live) return;
    const late = setTimeout(() => setCanRead(x => x ?? false), 15_000), stop = writeDown(() => ((document.getElementById('ctt-squawk-audio') as HTMLAudioElement | null)?.srcObject as MediaStream | null)?.getAudioTracks().find(t => t.readyState === 'live') ?? null, l => { deaf.current = 0; setCanRead(true); squawkLines.add(l); }, undefined, undefined, setCanRead);
    return () => { clearTimeout(late); stop(); setCanRead(null); };
  }, [live]);

  const [checking, setChecking] = useState(false), [found, setFound] = useState('');
  if (!on) return <PadSquawk onNote={onNote} />;

  /* From 2.0 the add-on can pick up its new files itself; older ones need the arrow at chrome://extensions. */
  const refresh = () => {
    if (Number(ver.split('.')[0]) < 2) { onNote(NOTE.old); return; }
    ask('update'); setTimeout(() => window.location.reload(), 1500);
  };
  const toggle = async () => {
    if (old) { refresh(); return; }
    setBusy(true);
    const r = await ask(live ? 'stop' : 'play', undefined, 60_000);   // the add-on may have to open and load Benzinga, hidden
    setSt(r); setBusy(false);
    if (r.state === 'playing' || (live && r.state === 'stopped')) return;
    onNote(r.detail || NOTE[r.state ?? ''] || 'Squawk did not start');
  };
  /* "On, but no sound" (owner, 23 Dec 2026): looks at the volume, then at the add-on's own check of the Benzinga side, says which it is
     and starts over when the link is dead. Starting over closes the hidden Benzinga window and opens a new one. */
  const check = async () => {
    setChecking(true); setFound('');
    const tell = (t: string) => { setFound(t); setChecking(false); };
    if ((st.muted && !hide) || st.volume === 0) {
      let r: Reply = st;
      if (st.muted) r = await ask('unmute');
      if (st.volume === 0) r = await ask('volume', 50);
      setSt(s => ({ ...s, ...r })); tell('It was muted here · sound is back on'); return;
    }
    const d = await ask('debug', undefined, 20_000), words = (d.panel ?? '').trim();
    if (d.b?.total != null && d.a?.total != null && d.b.total - d.a.total > 1e-4) { tell('Sound is reaching TapeDeck · check this tab’s mute and your Mac’s sound output'); return; }
    if (d.state === 'debug' && d.link === 'connected' && /waiting/i.test(words)) { tell('Working · Benzinga says nobody is talking'); return; }
    setBusy(true);
    await ask('stop', undefined, 10_000);
    const r = await ask('play', undefined, 60_000);
    setSt(r); setBusy(false);
    tell(r.state === 'playing' ? `Restarted${words && words !== 'no row' ? ` · Benzinga said “${words.slice(0, 40)}”` : ''}` : r.detail || NOTE[r.state ?? ''] || 'Restart failed · press Squawk again');
  };
  const mute = () => setBaxtorReads(!reads);
  const volume = (v: number) => { setSt(s => ({ ...s, volume: v })); ask('volume', v); };
  const label = waiting4click ? 'Squawk starts at your first click or key press' : busy ? 'Squawk: connecting…' : live ? 'Stop Equity Squawk' : 'Play Equity Squawk (Benzinga Pro)';

  return (
    <span className="hidden md:flex items-center gap-1 shrink-0">
      <button onClick={toggle} disabled={busy} title={label} aria-label={label} aria-pressed={live}
        className={`flex h-5 items-center gap-1 rounded px-1.5 text-[11px] transition-colors disabled:opacity-60 ${live ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
        <svg viewBox="0 0 24 24" className={`w-3 h-3 ${busy ? 'animate-pulse' : ''}`} fill="currentColor">{live ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5l11 7-11 7z" />}</svg>
        Squawk
      </button>
      {waiting4click && <span className="whitespace-nowrap text-[11px] text-[var(--muted)]">Click anywhere to hear it</span>}
      {old && <button onClick={refresh} title="Updates the squawk add-on and reloads this page" className="whitespace-nowrap text-[11px] text-[var(--warn)] hover:underline">Update squawk</button>}
      {!busy && FIX[st.state ?? ''] && <button onClick={() => ask('show')} title={NOTE[st.state ?? '']} className="whitespace-nowrap text-[11px] text-[var(--warn)] hover:underline">{FIX[st.state ?? '']}</button>}
      {found && !st.talking && <span className="max-w-[26rem] truncate text-[11px] text-[var(--text)]" title={found}>{found}</span>}
      {live && <>
        <button onClick={mute} title={reads ? (st.muted ? 'Baxtor reads you the headlines. Press to hear the original' : 'Baxtor can’t follow the squawk right now, so the original plays') : 'Playing the original. Press to have Baxtor read you the headlines instead'} aria-label={reads ? 'Hear the original squawk' : 'Have Baxtor read the squawk'} aria-pressed={!!st.muted}
          className={`w-6 h-5 grid place-items-center rounded ${st.muted ? 'text-[var(--down)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />{st.muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />}</svg>
        </button>
        <input type="range" min={0} max={100} value={st.volume ?? 50} onChange={e => volume(Number(e.target.value))} onPointerUp={e => e.currentTarget.blur()} aria-label="Squawk volume" title={`Squawk volume ${st.volume ?? 50}`} className="h-1 w-16 accent-[var(--accent)]" />
        <span className="flex items-center gap-1 whitespace-nowrap text-[11px]" title={st.panel ? `Benzinga says: ${st.panel}` : undefined}>
          <span className={`h-1.5 w-1.5 rounded-full ${st.talking ? 'animate-pulse' : ''}`} style={{ background: st.talking ? 'var(--up)' : 'var(--faint)' }} />
          {st.talking ? 'Talking' : st.heardAt ? `Quiet · last heard ${TIME.format(new Date(st.heardAt))}` : /receiving/i.test(st.panel ?? '') ? 'Benzinga on air · nothing heard yet' : 'Connected · nobody talking yet'}
        </span>
        {!st.talking && <button onClick={check} disabled={checking} title="Finds out why it is quiet, and restarts the squawk if its link is dead" className="whitespace-nowrap text-[11px] text-[var(--accent)] hover:underline disabled:opacity-60">{checking ? 'Checking…' : 'No sound?'}</button>}
        {pads > 0 && <span className="whitespace-nowrap text-[11px] text-[var(--accent)]" title="Squawk is also playing on an iPad">iPad{pads > 1 ? ` ×${pads}` : ''}</span>}
      </>}
    </span>
  );
}

const PAD_NOTE: Partial<Record<PadState, string>> = {
  'no-answer': 'No answer from your Mac. Open TapeDeck there with squawk playing, then tap Squawk again',
  lost: 'The sound from your Mac stopped. Both need to be on the same Wi-Fi — tap Squawk to try again',
  error: 'Squawk could not start — tap again',
};
/** The Mac's squawk on a touch screen without the add-on (iPad, phone), sent over the same Wi-Fi. The phone holds this at its root
 *  so the sound keeps playing while it changes tabs (owner, 19 Dec 2026: "squawk should work on the phone too"). */
export function usePadSquawk(onNote: (s: string) => void) {
  const [touch, setTouch] = useState(false);
  const [state, setState] = useState<PadState>('off');
  const stop = useRef<(() => void) | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const note = useRef(onNote);
  useEffect(() => { note.current = onNote; }, [onNote]);
  useEffect(() => { setTouch(window.matchMedia('(any-pointer: coarse)').matches && 'RTCPeerConnection' in window); return () => stop.current?.(); }, []);
  const playing = state === 'on', asking = state === 'asking';
  const tap = useCallback(() => {
    if (stop.current) { stop.current(); stop.current = null; if (playing || asking) return; }
    if (!audio.current) { audio.current = document.createElement('audio'); audio.current.setAttribute('playsinline', ''); document.body.append(audio.current); }
    stop.current = hearSquawk(audio.current, s => { setState(s); const n = PAD_NOTE[s]; if (n) note.current(n); });
  }, [playing, asking]);
  return { touch, playing, asking, tap };
}

/** A touch screen without the add-on (the iPad): plays the Mac's squawk, sent over the same Wi-Fi. */
function PadSquawk({ onNote }: { onNote: (s: string) => void }) {
  const { touch, playing, asking, tap } = usePadSquawk(onNote);
  if (!touch) return null;
  return (
    <button onClick={tap} aria-pressed={playing} title="Plays the squawk from your Mac’s TapeDeck (same Wi-Fi)"
      className={`flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[12px] ${playing ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)]'}`}>
      <svg viewBox="0 0 24 24" className={`h-3 w-3 ${asking ? 'animate-pulse' : ''}`} fill="currentColor">{playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5l11 7-11 7z" />}</svg>
      {asking ? 'Squawk: connecting…' : playing ? 'Squawk from your Mac' : 'Squawk'}
    </button>
  );
}
