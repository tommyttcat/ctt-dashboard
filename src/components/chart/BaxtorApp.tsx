'use client';

/* components/chart/BaxtorApp.tsx — Baxtor's own window, in the Mac app or as an installed web app (owner, 2 Jan 2027: "taking it out of TD … I dont want to have to enable it from there"). The Mac app
 * (../baxtor-mac) shows this page; the talking, skills, memory and board are VoiceDock's, the same code TapeDeck uses.
 *
 * Cost: this stays open day and night, so nothing here may run on a timer. TapeDeck's lists (CardsHarvester, which polls) are loaded only when a
 * question needs them and unloaded after 10 minutes without one; the Trading Desk is one read, at most every 5 minutes, only when asked. Waiting for the
 * iPad is one KV read each 15 s (padMic). Owner only, so flat in subscribers. */
import { isOld, sawBuild, setBuild } from '@/lib/voice/fresh';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { subscribeCards, subscribeData } from '@/lib/cardsBus';
import BaxtorLogo from './BaxtorLogo';
import { Gear } from './BaxtorSettings';
import { poll } from '@/lib/poll';
import { loadDesk } from '@/lib/chart/deskFeed';
import { nativeApp, nativePort, type NativeApp } from '@/lib/voice/native';
import type { Want } from '@/lib/voice/skills';
import type { TapeSays } from '@/lib/voice/tapeLink';
import VoiceDock, { type PadState, type Stage } from './VoiceDock';
import BaxtorBoard from './BaxtorBoard';

const CardsHarvester = dynamic(() => import('./Watchlists').then(m => m.CardsHarvester), { ssr: false });
const VARS = { '--bg': '#070b14', '--panel': '#0a101c', '--raise': '#111a2b', '--line': 'rgba(255,255,255,0.06)', '--line2': 'rgba(255,255,255,0.10)', '--text': '#e7eaf3', '--muted': '#8a94a8', '--faint': '#5b6478', '--accent': '#8b7cf6', '--accent-soft': 'rgba(139,124,246,0.16)', '--down': '#f0566a', '--warn': '#f5b94a', '--up': '#3ddc97' } as React.CSSProperties;
export const KEEP_LISTS = 10 * 60_000, DESK_OLD = 5 * 60_000;
const touch = () => window.matchMedia('(pointer: coarse)').matches;
/** No Mac app around this page: what would move TapeDeck's screen says so, and he draws on the board instead. */
const alone = () => { throw new Error('TapeDeck’s screen can’t be moved from this web app. Draw it on the board instead'); };
const NONE = () => () => undefined, wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const TRY = ['How’s the market?', 'Compare Nvidia and AMD this year', 'Show my to-do board', 'Morning briefing'];

/** Loads what a question needs, then lets it go. */
function useReady() {
  const [lists, setLists] = useState(false), off = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), on = useRef(false), deskAt = useRef(0);
  useEffect(() => () => clearTimeout(off.current), []);
  const ready = useCallback(async (w: Want) => {
    if (w === 'desk') { if (Date.now() - deskAt.current > DESK_OLD) { await loadDesk(); deskAt.current = Date.now(); await wait(50); } return; }
    clearTimeout(off.current); off.current = setTimeout(() => { on.current = false; setLists(false); }, KEEP_LISTS);
    if (on.current) return;
    on.current = true; setLists(true);
    let n = 0, tiles = false, events = false, moved = Date.now(); const began = Date.now();
    const stops = [subscribeCards(l => { n = l.filter(x => x.tickers.length).length; moved = Date.now(); }), subscribeData<string>('scoreTiles', t => { tiles = !!t; }), subscribeData('keyEvents', e => { events = !!e; })];
    /* At least 3 s, so lists kept from last time are replaced; then until they stop changing. */
    while (Date.now() - began < 12_000 && !(n >= 3 && tiles && events && Date.now() - moved > 1000 && Date.now() - began > 3000)) await wait(250);
    stops.forEach(f => f());
  }, []);
  return { lists, ready };
}

const AppCtx = createContext<{ app: NativeApp | null; linked: boolean; denied: boolean }>({ app: null, linked: false, denied: false });
/* The owner only wants to know whether the iPad is connected (2 Jan 2027); what to do about it is on the hover. */
const PAD: Record<PadState, [says: string, dot: string, hover: string]> = {
  on: ['iPad connected', 'var(--up)', ''],
  waiting: ['iPad not connected', 'var(--faint)', 'On the iPad, open app.confluencetradingtools.com/tapedeck/remote and tap Connect.'],
  failed: ['iPad can’t connect', 'var(--warn)', 'Put both on the same Wi-Fi and turn off any VPN. Still trying.'],
  silent: ['No sound from iPad', 'var(--warn)', 'Keep the Baxtor page open on the iPad, or tap Connect there again.'],
};
function Window({ s }: { s: Stage }) {
  const { app, linked, denied } = useContext(AppCtx), tap = useSyncExternalStore(NONE, touch, () => false), [text, setText] = useState(''), box = useRef<HTMLInputElement>(null);
  const btn = (on = false) => `h-8 rounded-md px-3 text-[13px] ${on ? 'bg-[var(--accent-soft)] text-[var(--text)]' : 'text-[var(--muted)] hover:bg-[var(--raise)] hover:text-[var(--text)]'}`;
  const send = (q: string) => { const t = q.trim(); if (!t) return; s.ask(t); setText(''); };
  return (
    <main style={VARS} className="fixed inset-0 flex flex-col bg-[var(--bg)] font-sans text-[var(--text)] antialiased" data-baxtor={s.st.phase}>
      <header className="flex h-12 shrink-0 items-center gap-1 px-4">
        <span className="mr-auto flex items-center gap-2 text-[13px] text-[var(--muted)]">{s.board && <span className="mr-1.5 flex items-center gap-1.5 font-semibold text-[var(--text)]"><BaxtorLogo size={24} />Baxtor</span>}{app && <><span aria-hidden className="h-2 w-2 rounded-full" style={{ background: linked ? 'var(--up)' : 'var(--faint)' }} />{linked ? 'Linked to TapeDeck' : 'TapeDeck is not open'}</>}{s.pad && <span role="status" className="ml-3 flex items-center gap-2" title={PAD[s.pad][2] || undefined}><span aria-hidden className="h-2 w-2 rounded-full" style={{ background: PAD[s.pad][1] }} />{PAD[s.pad][0]}</span>}</span>
        {s.board && <button type="button" onClick={() => s.draw(null)} className={btn()}>Clear board</button>}
        <button type="button" onClick={s.tasks} className={btn()}>To do</button>
        {s.sees && <button type="button" onClick={s.toggleEye} title="Baxtor gets a picture of the screen your mouse is on with each question. Press to stop" className={btn(true)}>Sees your screen</button>}
        <button type="button" onClick={s.toggleMem} aria-label="Settings" title="Settings" className={`grid w-8 place-items-center !px-0 ${btn(s.mem)}`}><Gear /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4">
        {s.board ? <BaxtorBoard full board={s.board} light={false} onClose={() => s.draw(null)} onDrop={s.drop} /> : (
          <div className="mx-auto flex h-full max-w-[640px] flex-col items-center justify-center pb-8 text-center">
            <BaxtorLogo size={112} />
            <h1 className="mt-4 text-[34px] font-semibold tracking-[-0.02em]">Baxtor</h1>
            <p className="mt-2 text-[16px] leading-[1.5] text-[var(--muted)]">{s.listening ? 'Say “Baxtor”, then ask.' : tap ? 'Tap the microphone and talk, or type.' : 'Type below, or hold Space and speak.'}</p>
            <div className="mt-7 flex flex-wrap justify-center gap-2">{TRY.map(t => <button type="button" key={t} onClick={() => send(t)} className="h-10 rounded-lg border border-[var(--line2)] px-4 text-[14px] hover:bg-[var(--raise)]">{t}</button>)}</div>
          </div>)}
      </div>
      <footer className="mx-auto w-full max-w-[820px] shrink-0 px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-3">
        <div aria-live="polite" className="max-h-[38vh] overflow-y-auto px-2 text-[15px] leading-[1.55]">
          {denied && <p className="mb-2 text-[var(--warn)]">Baxtor can’t listen for its name yet. In System Settings, Privacy &amp; Security, turn Baxtor on under Microphone and Speech Recognition, then reopen it.</p>}
          {s.says}
        </div>
        <form onSubmit={e => { e.preventDefault(); send(text); }} className="mt-3 flex h-14 items-center gap-3 rounded-2xl border border-[var(--line2)] bg-[var(--panel)] pl-3 pr-2 focus-within:border-[var(--accent)]">
          <button type="button" onClick={s.quiet ? s.talk : s.stop} aria-label={s.quiet ? 'Talk' : 'Stop'} className="relative h-9 w-9 shrink-0 rounded-full" style={{ background: s.st.phase === 'listening' ? 'var(--down)' : 'var(--accent)' }}>
            <svg viewBox="0 0 24 24" className="mx-auto h-5 w-5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" aria-hidden>{s.quiet ? <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></> : <rect x="7" y="7" width="10" height="10" rx="1.5" fill="#fff" />}</svg>
          </button>
          <input ref={box} value={text} onChange={e => setText(e.target.value)} placeholder={tap && s.quiet ? 'Ask Baxtor' : s.label} aria-label="Ask Baxtor" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-[var(--muted)]" />
          <button type="submit" disabled={!text.trim()} className="h-10 rounded-xl px-4 text-[14px] font-semibold text-[var(--accent)] disabled:opacity-40">Ask</button>
        </form>
      </footer>
      {s.settings}
    </main>
  );
}

export default function BaxtorApp({ build = '' }: { build?: string }) {
  const port = useSyncExternalStore(NONE, nativePort, () => null), [app, setApp] = useState<NativeApp | null>(null), [tape, setTape] = useState<TapeSays & { t: 'state' } | null>(null), [denied, setDenied] = useState(false), [linked, setLinked] = useState(false), { lists, ready } = useReady();
  const began = useRef(0), idle = useRef(true);
  useEffect(() => { if (port) setApp(nativeApp(port)); }, [port]);   // eslint-disable-line react-hooks/set-state-in-effect -- the Mac app is only there in the browser
  useEffect(() => { if (!app) return; const look = () => { setDenied(app.ear() !== 'ready'); setLinked(app.linked()); }; look(); return app.subscribe(look); }, [app]);
  useEffect(() => app?.onTape(m => { if (m.t === 'state') setTape(m); }), [app]);
  /* A page that never closes would never get an update: it reloads itself once a day, when nothing is going on. The board, tasks and memory are kept. */
  useEffect(() => { began.current = Date.now(); return poll(() => { if (idle.current && Date.now() - began.current > 20 * 3600_000) location.reload(); }, 10 * 60_000); }, []);
  /* After an update he had skills this page did not know ("he can't access live weather data", 2 Jan 2027). So it looks every 15 minutes, and each talk
     says too; it then loads the new version once nothing is going on. */
  useEffect(() => {
    setBuild(build);
    const turn = () => { const typing = [...document.querySelectorAll('input')].some(i => i.type === 'text' && i.value); if (isOld() && idle.current && !typing && !document.querySelector('[role="dialog"]')) location.reload(); };
    const stop = poll(() => { if (idle.current) void fetch('/api/admin/chart/voice', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => { sawBuild(j?.build); turn(); }, () => undefined); }, 15 * 60_000), quick = poll(turn, 20_000);
    return () => { stop(); quick(); };
  }, [build]);
  const go = app?.tape;
  return (
    <AppCtx.Provider value={{ app, linked, denied }}>
      {lists && <CardsHarvester />}
      <VoiceDock symbol={linked ? tape?.symbol ?? '' : ''} timeframe={tape?.timeframe ?? ''} page={tape?.page ?? 'chart'} flow={tape?.flow ?? false} hits={[]} fixture={false} light={false} app={app} ready={ready}
        onChart={(s, tf) => (go ?? alone)({ do: 'chart', s, tf })} onPage={p => (go ?? alone)({ do: 'page', page: p })} onPlan={s => go?.({ do: 'plan', s })} onFlow={on => (go ?? alone)({ do: 'flow', on })}
        stage={Window} onIdle={i => { idle.current = i; }} />
    </AppCtx.Provider>
  );
}
