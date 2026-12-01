/* lib/chart/fixture.ts — sample data for looking at the CTT chart locally (dev only).
 *
 * `next dev` here is wired to PRODUCTION KV (CLAUDE.md), and the chart's routes are admin-only,
 * so the page cannot be seen locally with real data. `/admin/chart?fixture=1` on localhost draws
 * this made-up random walk instead and makes NO network calls — nothing reads or writes KV.
 * CttChart ignores the flag outside development.
 */

import type { Bar } from './indicators';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const seedOf = (sym: string) => [...sym].reduce((a, c) => a * 31 + c.charCodeAt(0), 7);

/** ms of an ET wall-clock time (EST, UTC-5 — good enough for a picture). */
const etMs = (date: string, mins: number) => Date.parse(`${date}T00:00:00-05:00`) + mins * 60000;

function weekdaysBack(n: number): string[] {
  const out: string[] = [];
  const d = new Date();
  while (out.length < n) {
    if (d.getDay() !== 0 && d.getDay() !== 6) out.unshift(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() - 1);
  }
  return out;
}

export function fixtureDaily(sym: string, n = 420): Bar[] {
  const r = rng(seedOf(sym));
  let p = 80 + r() * 120;
  return weekdaysBack(n).map(date => {
    const drift = 0.0009, vol = 0.018;
    const o = p * (1 + (r() - 0.5) * vol * 0.6);
    const c = o * (1 + drift + (r() - 0.48) * vol);
    const h = Math.max(o, c) * (1 + r() * vol * 0.5), l = Math.min(o, c) * (1 - r() * vol * 0.5);
    p = c;
    return { t: etMs(date, 0), o, h, l, c, v: Math.round(2e7 + r() * 3e7) };
  });
}

export function fixtureIntraday(sym: string, stepMin: number): Bar[] {
  const daily = fixtureDaily(sym);
  const r = rng(seedOf(sym) + stepMin);
  const days = weekdaysBack(stepMin <= 1 ? 1 : stepMin <= 5 ? 3 : stepMin <= 15 ? 8 : 25);
  const out: Bar[] = [];
  let p = daily[daily.length - days.length - 1]?.c ?? 100;
  for (const date of days) {
    for (let m = 240; m < 1200; m += stepMin) {
      const rth = m >= 570 && m < 960;
      const vol = (rth ? 0.0022 : 0.0008) * Math.sqrt(stepMin);
      const o = p, c = o * (1 + (r() - 0.495) * vol * 2);
      const h = Math.max(o, c) * (1 + r() * vol), l = Math.min(o, c) * (1 - r() * vol);
      p = c;
      const open = m === 570 ? 6 : m < 600 && rth ? 3 : 1;
      out.push({ t: etMs(date, m), o, h, l, c, v: Math.round((rth ? 4e5 : 3e4) * stepMin * open * (0.5 + r())) });
    }
  }
  return out;
}

export const FIXTURE_CONTEXT = {
  hits: [
    { src: 'sip', label: 'Stocks in Play', tier: 'green', checks: [['Above the 21-day', true], ['RS 70+', true], ['Volume 1.5x', true], ['Market above 200-day', null]] as [string, boolean | null][], reds: [], rs: 92, stage: 'Stage 2A' },
    { src: 'daily', label: 'Daily', tier: 'yellow', checks: [['Above the 21-day', true], ['Tight range', false]] as [string, boolean | null][], reds: ['range too wide'], rs: 92, stage: 'Stage 2A' },
  ],
  rs: 92, rsAsOf: '2026-11-30', rsReason: null,
};

export const fixtureBrief = (sym: string, ref: number) => ({
  sessionUpdates: {
    closing: { phase: 'CLOSING PRINT', paragraphs: [`**${sym}** closed near ${(ref * 1.004).toFixed(2)}, just under Friday's ${(ref * 1.012).toFixed(2)} high and above its 21-day average at ${(ref * 0.975).toFixed(2)}.`] },
  },
});
