/* lib/runnerInfo.ts — a ticker's usual volume and whether it is a fund, for Low-Price Runners and the Trading Desk's volume
 * leaders. Two FMP reads (~4 KB), kept for the day and shared by both. Server only. */

import { unstable_cache } from 'next/cache';
import type { RunnerInfo } from '@/lib/scans/runners';

async function fmp<T>(path: string): Promise<T[]> {
  const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${(process.env.FMP_API_KEY || '').trim()}`, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  if (!r.ok) throw new Error(`FMP ${r.status}`);
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('FMP: not a list');
  return j as T[];
}

/** `day` = the list's session: the average stops the day before it, so today's spike never counts as usual. A failed read throws, so it isn't cached. */
export const infoOf = unstable_cache(async (t: string, day: string): Promise<RunnerInfo> => {
  const back = (n: number) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const [bars, prof] = await Promise.all([
    fmp<{ date: string; volume: number }>(`historical-price-eod/light?symbol=${encodeURIComponent(t)}&from=${back(45)}&to=${back(1)}`),
    fmp<{ isEtf?: boolean; isFund?: boolean }>(`profile?symbol=${encodeURIComponent(t)}`),
  ]);
  const v = bars.filter(b => b.date < day).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20).map(b => b.volume || 0);
  return { avg: v.length < 10 ? null : v.reduce((x, y) => x + y, 0) / v.length || null, fund: !!(prof[0]?.isEtf || prof[0]?.isFund) };
}, ['chart-runner-info-v1'], { revalidate: 86_400 });
