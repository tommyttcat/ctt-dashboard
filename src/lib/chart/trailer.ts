/* lib/chart/trailer.ts — runs ⇧T's trailing stops while the big chart is open (rules: lib/chart/trail).
 *
 * One tab only (a browser lock), so two open charts can't both move a stop. Kept in this browser, so a refresh carries on. A test
 * tab sets sessionStorage ctt_squawk_skip and never runs it. Regular hours only.
 *
 * Cost: a clock check every 5 s (no request). Per trailed stock, once a candle: one broker read, one candles read, and one order
 * call only when the stop moves. Nothing while no stock is trailed. No KV of its own. */

import { getMarketDay } from '@/lib/marketCalendar';
import { etClock, type Bar } from './indicators';
import { candleKey, decide, type Trail, type TrailOrder } from './trail';
import { bq } from './brokerSel';

const KEY = 'ctt_trail_v1';
let trails: Record<string, Trail> = {};
let snap: Record<string, Trail> = trails;
const EMPTY: Record<string, Trail> = {};
const subs = new Set<() => void>();
const doneKey: Record<string, string> = {}, lastNote: Record<string, string> = {};
let note: (s: string) => void = () => {}, running = false, busy = false, lead = false;

const changed = () => { snap = { ...trails }; try { localStorage.setItem(KEY, JSON.stringify(trails)); } catch { /* storage off */ } subs.forEach(f => f()); };
export const subscribeTrails = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const getTrails = () => snap;
export const serverTrails = () => EMPTY;

export function inHours(now = Date.now()): boolean {
  const day = getMarketDay(new Date(now)), { mins } = etClock(now);
  return day.isTradingDay && mins >= 570 && mins < (day.status === 'early-close' ? 780 : 960);
}

export function startTrail(t: Trail): void { trails = { ...trails, [t.s]: t }; delete doneKey[t.s]; delete lastNote[t.s]; changed(); void check(); }
export function stopTrail(s: string): void { if (!trails[s]) return; const next = { ...trails }; delete next[s]; trails = next; changed(); }

const say = (s: string, text: string, once = false) => { if (once && lastNote[s] === text) return; lastNote[s] = text; note(text); };
const refresh = () => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); };

async function one(t: Trail): Promise<void> {
  const now = Date.now();
  const [snapR, barR] = await Promise.all([
    fetch(bq('/api/admin/broker', t.b ?? 'ts'), { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
    fetch(`/api/admin/chart/bars?s=${encodeURIComponent(t.s)}&tf=${t.tf}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  if (!trails[t.s]) return;                                              // switched off meanwhile
  if (!snapR?.account || !Array.isArray(barR?.bars)) { say(t.s, `Trailing ${t.s}: could not read the broker or the candles — the stop stays where it is`, true); return; }
  const bars: Bar[] = (barR.bars as number[][]).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
  const pos = (snapR.positions as { symbol: string; qty: number | null; last: number | null }[]).find(p => p.symbol === t.s) ?? null;
  const d = decide({ trail: t, now, env: snapR.env ?? '', pos, orders: (snapR.orders ?? []) as TrailOrder[], bars });
  if (d.do === 'off') { stopTrail(t.s); say(t.s, `Trailing ${t.s} is off: ${d.why}`); return; }
  if (d.do === 'none') { if (d.why) say(t.s, `Trailing ${t.s}: ${d.why}`, true); return; }
  const head = { 'Content-Type': 'application/json' };
  const res = d.do === 'move'
    ? await fetch(bq(`/api/admin/broker?id=${encodeURIComponent(d.id)}`, t.b ?? 'ts'), { method: 'PATCH', headers: head, body: JSON.stringify({ stop: d.stop }) }).then(async r => ({ ok: r.ok, m: (await r.json().catch(() => ({}))).error as string | undefined })).catch(() => ({ ok: false, m: 'network error' }))
    : await fetch(bq('/api/admin/broker/hotkey', t.b ?? 'ts'), { method: 'POST', headers: head, body: JSON.stringify({ symbol: t.s, intent: 'sl', at: d.stop, price: pos?.last, smart: { side: t.side, names: ['trailing, the last 2 candles'], tf: t.tf, qty: pos?.qty } }) })
        .then(async r => { const j = await r.json().catch(() => ({})); return { ok: !!j.ok, m: j.message as string | undefined }; }).catch(() => ({ ok: false, m: 'network error' }));
  say(t.s, res.ok ? `Trailing ${t.s}: stop now ${d.stop.toFixed(2)}` : `Trailing ${t.s}: stop NOT moved — ${res.m || 'the broker refused it'}`);
  refresh();
}

async function check(): Promise<void> {
  if (!lead || busy) return;
  busy = true;
  try {
    for (const t of Object.values(trails)) {
      const now = Date.now(), key = candleKey(now, t.min);
      if (!inHours(now) || doneKey[t.s] === key) continue;
      // Just after a close, give the feed a few seconds to finish the candle.
      if (doneKey[t.s] && candleKey(now - 6000, t.min) !== key) continue;
      doneKey[t.s] = key;
      await one(t);
    }
  } finally { busy = false; }
}

/** Once per page. `isFixture`: the sample chart never trails. */
export function runTrailer(onNote: (s: string) => void): void {
  note = onNote;
  if (running || typeof window === 'undefined') return;
  running = true;
  try { if (sessionStorage.getItem('ctt_squawk_skip')) return; } catch { /* storage off */ }
  const go = () => {
    lead = true;
    try {
      const j = JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, Trail>;
      for (const t of Object.values(j)) if (t?.s && t.min > 0 && (t.side === 'long' || t.side === 'short') && !trails[t.s]) trails = { ...trails, [t.s]: t };
      if (Object.keys(trails).length) { changed(); note(`Still trailing ${Object.keys(trails).join(', ')}`); }
    } catch { /* unreadable: nothing is trailed */ }
    const loop = () => { void check().finally(() => setTimeout(loop, 5000)); };
    loop();
  };
  if (!navigator.locks) { go(); return; }
  navigator.locks.request('ctt-trail', () => { go(); return new Promise(() => {}); }).catch(() => {});   // waits: a second tab takes over when the first closes
}
export const trailerLeads = () => lead;
