/* lib/chart/fillSound.ts — the sound when an order fills: two soft boops, up for a buy, down for a sell. Made in the browser, no file.
 * A browser allows sound only after a click, tap or key on the page, so the first one wakes it (armFillSound). With TapeDeck open in
 * two tabs only the first to notice plays it. */

let ctx: AudioContext | null = null;
const KEY = 'ctt_fill_sound';

export function armFillSound(): () => void {
  const wake = () => {
    try { ctx ??= new AudioContext(); if (ctx.state !== 'running') void ctx.resume().catch(() => {}); } catch { /* no sound here */ }
  };
  const ev = ['pointerdown', 'pointerup', 'keydown'] as const;
  ev.forEach(e => window.addEventListener(e, wake, true));
  return () => ev.forEach(e => window.removeEventListener(e, wake, true));
}

export function playFill(dir: 'buy' | 'sell'): boolean {
  try { if (sessionStorage.getItem('ctt_squawk_skip')) return false; } catch { /* storage off */ }   // a test tab stays quiet
  try { ctx ??= new AudioContext(); } catch { return false; }
  const c = ctx;
  void c.resume().catch(() => {});
  if (c.state !== 'running') return false;
  // A fill often comes in several pieces, and another tab may have seen it too: one sound per 1.2 s.
  try { const last = Number(localStorage.getItem(KEY) ?? 0); if (Date.now() - last < 1200) return false; localStorage.setItem(KEY, String(Date.now())); } catch { /* storage off */ }
  ring(c, c.destination, dir);
  return true;
}

/** One boop: a stop moved. `direct`: the broker has just confirmed a move made here, so it plays at once; the panel's next read of the
 *  same move (or another open tab's) stays quiet. */
export function playStopMove(symbol: string, direct = false): void {
  try { if (sessionStorage.getItem('ctt_squawk_skip')) return; } catch { /* storage off */ }
  try { ctx ??= new AudioContext(); } catch { return; }
  void ctx.resume().catch(() => {});
  if (ctx.state !== 'running') return;
  try {
    const last = JSON.parse(localStorage.getItem('ctt_stop_sound') ?? 'null') as { symbol: string; at: number } | null;
    if (!direct && last && last.symbol === symbol && Date.now() - last.at < 18_000) return;   // another tab reads every 15 s
    localStorage.setItem('ctt_stop_sound', JSON.stringify({ symbol, at: Date.now() }));
  } catch { /* storage off */ }
  ring(ctx, ctx.destination, 'move');
}

/** "Boop" (the owner's pick of 42, 14 Dec 2026; it replaced the 3 Dec wood block): round, low, soft sine notes, each sliding down
 *  15% into its pitch. Two rising for a buy, two falling for a sell, one for a moved stop. */
export function ring(c: AudioContext, to: AudioNode, dir: 'buy' | 'sell' | 'move'): void {
  (dir === 'buy' ? [330, 440] : dir === 'sell' ? [440, 330] : [392]).forEach((hz, i) => {
    const t = c.currentTime + 0.02 + i * 0.1, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(hz * 1.15, t);
    o.frequency.exponentialRampToValueAtTime(hz, t + 0.04);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.45, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(to);
    o.start(t); o.stop(t + 0.18);
  });
}

/** A price alert hit (owner, 10 Dec 2026: "price alerts like TV"): a bright three-note bell, clearly not an order's boop. With TapeDeck
 *  open in two tabs of one browser only the first to see the alert plays it. False when the browser has not allowed sound yet. */
export function playAlert(id: string): boolean {
  try { if (sessionStorage.getItem('ctt_squawk_skip')) return false; } catch { /* storage off */ }
  try { ctx ??= new AudioContext(); } catch { return false; }
  const c = ctx;
  void c.resume().catch(() => {});
  if (c.state !== 'running') return false;
  try {
    const last = JSON.parse(localStorage.getItem('ctt_alert_sound') ?? 'null') as { id: string; at: number } | null;
    if (last && last.id === id && Date.now() - last.at < 10_000) return false;
    localStorage.setItem('ctt_alert_sound', JSON.stringify({ id, at: Date.now() }));
  } catch { /* storage off */ }
  [880, 1175, 1568, 1175, 1568].forEach((hz, i) => {
    const t = c.currentTime + 0.02 + i * 0.13, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.32, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + 0.52);
  });
  return true;
}
