/* lib/scans/scanEarnings.ts — who reports around today, for /api/scanner/run (server only).
 *
 * FMP's earnings calendar, yesterday to two days out (28 Dec 2026, owner: "Switch to FMP"; the Benzinga key it used is
 * disabled, so every row's earnings had been blank). Asked one day at a time: FMP cuts a reply at 4,000 rows, which a
 * whole peak-season week reaches. FMP gives no before-open / after-close time, so `when` is empty, and a company
 * reporting today counts as still to report until its EPS is in.
 *
 * Cost: 4 small calls, cached 30 min and shared by every run: ~80 KB a refresh in a quiet week, up to ~840 KB in peak
 * season. No KV. A failed call is not cached; the scan then runs without earnings. */
import { unstable_cache } from 'next/cache';

export interface EarningsEntry {
  date: string; when: string; reported: boolean;
  epsEstimate: number | null; epsActual: number | null;
  revEstimate: number | null; revActual: number | null; epsSurprisePct: number | null;
}
export interface FmpEarn { symbol?: string; date?: string; epsActual?: number | null; epsEstimated?: number | null; revenueActual?: number | null; revenueEstimated?: number | null }
type Slim = [t: string, date: string, epsA: number | null, epsE: number | null, revA: number | null, revE: number | null];

const n = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** US tickers only (FMP lists foreign ones with a dot suffix, share classes with a dash), as the scans spell them. */
export function slimEarnings(rows: FmpEarn[]): Slim[] {
  const out: Slim[] = [];
  for (const r of rows) {
    const s = String(r?.symbol ?? '').toUpperCase(), d = String(r?.date ?? '').slice(0, 10);
    if (!/^[A-Z]{1,5}(-[A-Z])?$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    out.push([s.replace('-', '.'), d, n(r.epsActual), n(r.epsEstimated), n(r.revenueActual), n(r.revenueEstimated)]);
  }
  return out;
}

/** Ticker → its earliest report in the window. */
export function earningsMapOf(rows: Slim[], today: string): Map<string, EarningsEntry> {
  const out = new Map<string, EarningsEntry>();
  for (const [t, date, epsActual, epsEstimate, revActual, revEstimate] of rows) {
    const prev = out.get(t);
    if (prev && prev.date <= date) continue;
    out.set(t, {
      date, when: '', reported: date < today || epsActual != null, epsEstimate, epsActual, revEstimate, revActual,
      epsSurprisePct: epsActual != null && epsEstimate ? Math.round(((epsActual - epsEstimate) / Math.abs(epsEstimate)) * 10000) / 100 : null,
    });
  }
  return out;
}

const windowRows = unstable_cache(async (days: string[]): Promise<Slim[]> => {
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) throw new Error('no FMP key');
  const lists = await Promise.all(days.map(async d => {
    const r = await fetch(`https://financialmodelingprep.com/stable/earnings-calendar?from=${d}&to=${d}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const j = r.ok ? await r.json() : null;
    if (!Array.isArray(j)) throw new Error(`earnings calendar ${d}: ${r.status}`);
    return j as FmpEarn[];
  }));
  return slimEarnings(lists.flat());
}, ['scan-earnings-v1'], { revalidate: 1800 });

/** `today` = the New York date, YYYY-MM-DD. */
export async function scanEarnings(today: string): Promise<Map<string, EarningsEntry>> {
  const noon = Date.parse(`${today}T12:00:00Z`);
  const days = [-1, 0, 1, 2].map(i => new Date(noon + i * 86400000).toISOString().slice(0, 10));
  try { return earningsMapOf(await windowRows(days), today); }
  catch (e) { console.error('[scan-earnings]', e instanceof Error ? e.message : 'failed'); return new Map(); }
}
