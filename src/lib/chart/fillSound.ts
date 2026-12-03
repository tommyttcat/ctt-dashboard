/* lib/chart/fillSound.ts — the sound when an order fills: a small bell, once for a buy, twice and lower for a sell. Made in the browser, no file.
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

/** A small struck bell: a clear note with a bell's uneven overtones, each fading faster than the one below it, and a soft tap at the
 *  start. A buy rings once, high; a sell twice, lower. */
export function ring(c: AudioContext, to: AudioNode, dir: 'buy' | 'sell'): void {
  const hits: [number, number][] = dir === 'buy' ? [[0, 1318.5]] : [[0, 987.77], [0.16, 783.99]];
  for (const [at, hz] of hits) {
    const t = c.currentTime + 0.01 + at;
    for (const [mul, vol, fade] of [[1, 0.3, 1.1], [2, 0.1, 0.7], [2.76, 0.08, 0.45], [5.4, 0.035, 0.2]]) {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = hz * mul;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + fade);
      o.connect(g).connect(to);
      o.start(t); o.stop(t + fade + 0.02);
    }
  }
}
