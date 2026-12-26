/* lib/scans/runners.ts — Low-Price Runners: "scanner 2" from SMB Capital's small-account video (owner, 26 Dec 2026).
 * Price $1-$20, up 25%+ on the day, 1M+ shares traded, volume 5x+ usual. It only says where the unusual activity is; the video's
 * setup (a tight range above VWAP on fading volume) is left to the chart. NOT tested: no win rate exists for it.
 * These sit far below the site's usual $3 / $20M floor on purpose.
 *
 * The minute tick (api/breadth/athi/tick) already holds every US quote, so it applies the price rules and stores the few names that
 * pass; api/admin/chart/runners adds the usual volume and drops funds. */
import { kv } from '@vercel/kv';
import type { LiveRow } from '@/lib/liveQuotes';
import { sessionShare } from '@/lib/scans/checklist';

export const RUNNERS_KEY = 'runners_v1';
export const RUNNER_RULES = { minPrice: 1, maxPrice: 20, minPct: 25, minVol: 1e6, minRvol: 5 };
const KEEP = 60;

export interface Runner { t: string; price: number; pct: number; vol: number }
export interface RunnersStored { at: number; rows: Runner[] }
export interface RunnerInfo { avg: number | null; fund: boolean }

/** The price, move and share-count rules, biggest move first. Rights, units and warrants (a fifth letter R / U / W) are left out. */
export function runnerCandidates(live: Pick<LiveRow, 'sym' | 'price' | 'volume' | 'prevClose'>[]): Runner[] {
  const R = RUNNER_RULES, out: Runner[] = [];
  for (const q of live) {
    if (!(q.prevClose > 0) || q.price < R.minPrice || q.price > R.maxPrice || q.volume < R.minVol || /^[A-Z]{4}[RUW]$/.test(q.sym)) continue;
    const pct = (q.price / q.prevClose - 1) * 100;
    if (pct >= R.minPct) out.push({ t: q.sym, price: q.price, pct: +pct.toFixed(2), vol: Math.round(q.volume) });
  }
  return out.sort((a, b) => b.pct - a.pct).slice(0, KEEP);
}

/** Volume so far against the usual for this time of day (20-session average), as the lists' RVol column paces it. */
export function runnerRvol(vol: number, avg: number, at: number, now = at): number {
  const day = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(at)).map(x => [x.type, x.value]));
  return vol / (avg * sessionShare(day(at), (+p.hour % 24) * 60 + +p.minute, day(now), 0));
}

/** The finished list: no funds, a known usual volume (10+ sessions of history), and 5x+ it. */
export function finishRunners(s: RunnersStored, info: Record<string, RunnerInfo | undefined>): (Runner & { rvol: number })[] {
  return s.rows.flatMap(r => {
    const i = info[r.t];
    if (!i || i.fund || !i.avg) return [];
    const rvol = runnerRvol(r.vol, i.avg, s.at);
    return rvol >= RUNNER_RULES.minRvol ? [{ ...r, rvol: +rvol.toFixed(1) }] : [];
  });
}

/** Kept 5 days, so a weekend or holiday still shows the last session's list. */
export const writeRunners = (live: LiveRow[], at: number) => kv.set(RUNNERS_KEY, { at, rows: runnerCandidates(live) } satisfies RunnersStored, { ex: 5 * 86_400 });
