'use client';
/* components/chart/useHerald.ts — Baxtor speaks first (lib/voice/herald has the rules): price and Trading Desk alerts, control changing hands on the charted
 * stock, news on Favorites and the charted stock, and big economic events five minutes ahead. In the computer's own voice, from TapeDeck, which already holds all
 * of it but the news: one call every 5 minutes while in sight, 4:00-20:00 ET (api/admin/chart/news-watch has the cost). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeControl } from '@/lib/chart/controlFeed';
import { tickSession } from '@/lib/chart/liveTicks';
import { turnFavs } from '@/lib/chart/turnWatch';
import { poll } from '@/lib/poll';
import { etDayKey, getEstDateInfo, parseEtDateTime } from '@/lib/summary/insights';
import { alertWords, dueSoon, flipWords, hush, newsWords, speak } from '@/lib/voice/aloud';
import { flip, hear, nextWords, quietHerald, type FlipState, type Said } from '@/lib/voice/herald';
import { baxtorReads, sayLine, squawkLines } from '@/lib/voice/squawkLog';
import { savedVoice } from '@/lib/voice/voices';
import type { AlertHit } from './AlertToasts';
import type { KeyEvents } from './TodayEvents';

const ON = 'ctt_voice_alerts', SAID = 'ctt_herald_said', FRESH = 30 * 60_000;
/** Two TapeDeck windows side by side must not both say it. */
function mine(id: string): boolean {
  try {
    const l = JSON.parse(localStorage.getItem(SAID) || '[]') as string[];
    if (l.includes(id)) return false;
    localStorage.setItem(SAID, JSON.stringify([...l, id].slice(-100)));
  } catch { /* storage off: say it */ }
  return true;
}

export function useHerald(o: { run: boolean; fixture: boolean; hits: AlertHit[]; symbol: string; busy: boolean; events: () => KeyEvents | null; onTold: (text: string) => void }) {
  const { run, fixture, hits, symbol, busy } = o;
  const [want, setWant] = useState(false), on = run && want;
  useEffect(() => { setWant(localStorage.getItem(ON) !== '0'); }, []);   // eslint-disable-line react-hooks/set-state-in-effect -- read once, after the server's markup
  const now = useRef(o), h = useRef(quietHerald()), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), pump = useRef<() => void>(() => undefined);
  useEffect(() => { now.current = o; });
  useEffect(() => {
    pump.current = () => {
      clearTimeout(timer.current);
      const r = nextWords(h.current, Date.now(), now.current.busy);
      h.current = r.state;
      for (const x of r.say) if (mine(x.id)) { speak(x.text, savedVoice().accent); now.current.onTold(x.text); }
      if (r.again != null) timer.current = setTimeout(() => pump.current(), r.again);
    };
    window.speechSynthesis?.getVoices();   // Chrome loads the list the first time it is asked for
    return () => clearTimeout(timer.current);
  }, []);
  const tell = useCallback((x: Omit<Said, 'at'>) => { h.current = hear(h.current, { ...x, at: Date.now() }); pump.current(); }, []);
  useEffect(() => { if (busy) hush(); else pump.current(); }, [busy]);

  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const fresh = seen.current ? hits.filter(x => !seen.current!.has(x.id)) : [];   // what was already listed is not news
    seen.current = new Set([...(seen.current ?? []), ...hits.map(x => x.id)]);
    if (on) for (const x of fresh.slice(0, 6).reverse()) tell({ id: x.id, kind: !x.note ? 'price' : x.note.startsWith('News:') ? 'news' : 'desk', s: x.s, text: alertWords(x) });
  }, [hits, on, tell]);

  /* The squawk's major headlines, from the words written down here. Not while the original is being listened to. */
  useEffect(() => {
    if (!on || fixture) return;
    return squawkLines.subscribe(l => { const t = baxtorReads() && Date.now() - l.at < 60_000 ? sayLine(l.text) : null; if (t) tell({ id: `squawk|${l.at}`, kind: 'squawk', s: '', text: t }); });
  }, [on, fixture, tell]);

  const crypto = /USD$/.test(symbol);
  useEffect(() => {
    if (!on || fixture || !symbol || crypto) return;
    let f: FlipState = { side: null, next: null };
    return subscribeControl(symbol, c => {
      const r = flip(f, c); f = r.state;
      if (r.to) tell({ id: `control|${symbol}|${r.to}|${Math.floor(Date.now() / 600_000)}`, kind: 'control', s: symbol, text: flipWords(symbol, r.to) });
    });
  }, [on, fixture, symbol, crypto, tell]);

  useEffect(() => {
    if (!on || fixture) return;
    let alive = true, known: Set<string> | null = null;
    const load = () => {
      if (!tickSession()) return;
      const s = [...new Set([now.current.symbol, ...turnFavs()])].filter(x => x && !/USD$/.test(x));
      if (!s.length) return;
      fetch(`/api/admin/chart/news-watch?s=${s.map(encodeURIComponent).join(',')}`).then(r => (r.ok ? r.json() : null)).then((j: { items?: { s: string; title: string; at: number }[] } | null) => {
        if (!alive || !Array.isArray(j?.items)) return;
        const first = !known; known ??= new Set();
        for (const x of j.items) {
          const id = `news|${x.s}|${x.title}`;
          if (known.has(id)) continue;
          known.add(id);
          if (!first && Date.now() - x.at < FRESH) tell({ id, kind: 'news', s: x.s, text: newsWords(x.s, x.title) });
        }
      }).catch(() => undefined);
    };
    const t = setTimeout(load, 5000), stop = poll(load, 5 * 60_000);   // after Favorites have loaded
    return () => { alive = false; clearTimeout(t); stop(); };
  }, [on, fixture, tell]);

  useEffect(() => {
    if (!on) return;
    const look = () => {
      const et = getEstDateInfo(), min = et.getHours() * 60 + et.getMinutes(), day = etDayKey(0);
      for (const e of dueSoon((now.current.events()?.econ ?? []).map(x => ({ ...x, ...parseEtDateTime(x.date) })), day, min)) tell({ id: `event|${day}|${e.event}`, kind: 'price', s: '', text: `${e.event} in ${e.minutes! - min} minutes` });
    };
    look();
    const t = setInterval(look, 30_000);   // in the browser only: no requests
    return () => clearInterval(t);
  }, [on, tell]);

  const set = useCallback((x: boolean) => { setWant(x); localStorage.setItem(ON, x ? '1' : '0'); if (!x) { hush(); h.current = { ...h.current, queue: [] }; } }, []);
  return { on: want, set };
}
