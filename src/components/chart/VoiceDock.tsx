'use client';

/* components/chart/VoiceDock.tsx — talk to TapeDeck (owner, 2 Jan 2027: "a Jarvis / ultron setup … so I can interact via voice"). Hold Space or the
 * Talk button, speak, let go; it answers aloud and in a small box. What it can look up and do: lib/voice/skills (market data only; never the account,
 * never an order). Alerts aloud uses the computer's own voice and sends nothing anywhere. Desktop only. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeData } from '@/lib/cardsBus';
import { useDesk } from '@/lib/chart/deskFeed';
import { CONTROL_NAME } from '@/components/chart/ControlRead';
import { subscribeControl } from '@/lib/chart/controlFeed';
import { fetchPlan } from '@/lib/planResult';
import { etDayKey, getEstDateInfo, parseEtDateTime } from '@/lib/summary/insights';
import { browserMic, browserSpeaker } from '@/lib/voice/audio';
import { alertWords, dueSoon, hush, speak } from '@/lib/voice/aloud';
import { VoiceSession, type Pass, type VoiceState } from '@/lib/voice/session';
import { runSkill, type VoiceDeps, type VoicePage, type VoiceTf } from '@/lib/voice/skills';
import type { AlertHit } from './AlertToasts';
import { FIXTURE, type KeyEvents } from './TodayEvents';

const ALOUD = 'ctt_voice_alerts';
const LABEL = { off: '', connecting: 'Connecting…', listening: 'Listening…', thinking: 'Looking…', speaking: 'Speaking', ready: '' } as const;

function wordOf(s: string): string | null {
  let w: string | null = null;
  subscribeControl(s, c => { if (c.verdict && c.today && !c.stale) w = CONTROL_NAME[c.verdict.side]; })();
  return w;
}
async function getPass(): Promise<Pass> {
  const r = await fetch('/api/admin/chart/voice', { method: 'POST', signal: AbortSignal.timeout(15_000) }).catch(() => null), j = await r?.json().catch(() => null);
  if (!r?.ok || !j?.token) throw new Error(j?.error || 'google');
  return j as Pass;
}

export interface VoiceDockProps {
  symbol: string; timeframe: string; page: VoicePage; flow: boolean; hits: AlertHit[]; fixture: boolean;
  onChart: (s: string | null, tf: VoiceTf | null) => void; onPage: (p: VoicePage) => void; onPlan: (s: string) => void; onFlow: (on: boolean) => void;
}

export default function VoiceDock(props: VoiceDockProps) {
  const { hits, fixture } = props, desk = useDesk().data;
  const [st, setSt] = useState<VoiceState>({ phase: 'off', heard: '', said: '', error: null });
  const [open, setOpen] = useState(false), [aloud, setAloud] = useState(false);
  const now = useRef({ props, desk, events: null as KeyEvents | null }), session = useRef<VoiceSession | null>(null);
  useEffect(() => { now.current.props = props; now.current.desk = desk; });
  useEffect(() => { if (fixture) { now.current.events = FIXTURE; return; } return subscribeData<KeyEvents>('keyEvents', e => { now.current.events = e; }); }, [fixture]);

  const press = useCallback(() => {
    hush();
    if (!session.current) {
      const p = () => now.current.props;
      const deps: VoiceDeps = {
        get: async path => { const r = await fetch(path, { signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error('That could not be read right now'); return r.json(); },
        desk: () => now.current.desk, events: () => now.current.events,
        chart: () => ({ symbol: p().symbol, timeframe: p().timeframe, page: p().page, flow: p().flow }),
        word: wordOf, plan: s => fetchPlan(s, p().fixture),
        showChart: (s, tf) => p().onChart(s, tf), openPage: x => p().onPage(x), openPlan: s => p().onPlan(s), setFlow: on => p().onFlow(on),
      };
      session.current = new VoiceSession({
        pass: getPass, open: url => new WebSocket(url) as never, mic: browserMic(), speaker: browserSpeaker(), skill: (n, a) => runSkill(n, a, deps),
        on: s => { setSt(s); if (s.error || s.phase === 'listening' || s.phase === 'connecting') setOpen(true); },
      });
    }
    session.current.press();
  }, []);
  const release = useCallback(() => session.current?.release(), []);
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

  /* The box goes away by itself a while after the answer. */
  const quiet = st.phase === 'off' || st.phase === 'ready';
  useEffect(() => { if (!open || !quiet) return; const t = setTimeout(() => setOpen(false), 15_000); return () => clearTimeout(t); }, [open, quiet, st]);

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

  const live = st.phase === 'listening', cls = (on: boolean) => `px-1.5 h-5 rounded text-[11px] ${on ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`;
  return (
    <>
      <span className="hidden md:flex shrink-0 items-center gap-0.5 whitespace-nowrap" data-voice={st.phase}>
        <button type="button" aria-pressed={!quiet} className={`${cls(!quiet)} touch-none select-none`}
          title="Hold this button or the space bar, speak, then let go. It looks things up in TapeDeck and can change the chart. It never places orders or sees your account. Your voice goes to Google."
          onPointerDown={e => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); press(); }} onPointerUp={release} onPointerCancel={release} onContextMenu={e => e.preventDefault()}>
          {LABEL[st.phase] || 'Hold to talk'}
        </button>
        <button type="button" aria-pressed={aloud} onClick={toggle} className={cls(aloud)} title="Reads new price and Trading Desk alerts aloud, and warns 5 minutes before big economic events. Uses your computer’s own voice; nothing is sent anywhere">Alerts aloud</button>
      </span>
      {open && (
        <section data-voice-box aria-live="polite" className="fixed bottom-9 left-1/2 z-50 w-[420px] max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-xl border border-[var(--line2)] bg-[var(--panel)] p-3 text-[13px] leading-[1.5] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)]">
          <div className="flex items-center gap-2 text-[12px] text-[var(--muted)]">
            <span aria-hidden className={`h-2 w-2 rounded-full ${live ? 'animate-pulse bg-[var(--down)]' : quiet ? 'bg-[var(--faint)]' : 'bg-[var(--accent)]'}`} />
            <span>{LABEL[st.phase] || 'Hold Space to talk'}</span>
            <button type="button" onClick={() => { session.current?.end(); setOpen(false); }} aria-label="Close the voice assistant" className="ml-auto h-6 w-6 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]">×</button>
          </div>
          {st.heard && <p className="mt-1 text-[var(--muted)]">{st.heard}</p>}
          {st.said && <p className="mt-1 max-h-[180px] overflow-y-auto text-[var(--text)]">{st.said}</p>}
          {st.error && <p className="mt-1 text-[var(--warn)]">{st.error}</p>}
        </section>
      )}
    </>
  );
}
