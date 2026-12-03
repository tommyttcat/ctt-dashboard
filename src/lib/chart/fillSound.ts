/* lib/chart/fillSound.ts — the sound when an order fills: two notes, up for a buy, down for a sell. Made in the browser, no file.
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
  const notes = dir === 'buy' ? [659.25, 987.77] : [783.99, 523.25];
  notes.forEach((hz, i) => {
    const t = c.currentTime + i * 0.13, o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle'; o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (i ? 0.45 : 0.2));
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + 0.5);
  });
  return true;
}
