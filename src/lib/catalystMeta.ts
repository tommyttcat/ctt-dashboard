/* lib/catalystMeta.ts — sector and usual volume for the News page's catalyst rows (owner, 22 Dec 2026: "instead of the name, lets
 * put sector", "add RVOL to the right side"). Looked up once when a run is saved (api/catalysts POST) and stored on the row, so
 * readers cost nothing extra. Per NEW ticker of the day: FMP profile (~2 KB) + ~40 days of daily bars (~3 KB); a ticker already on
 * the day's previous run keeps its values. Usual volume = the last 20 finished sessions, as in catalysts/candidates and TapeDeck. */

import { compatFetch } from '@/lib/data/fmpCompat';
import { toCanonicalSector } from '@/lib/sectors';
import type { CatalystItem, CatalystsPayload } from '@/lib/catalysts';

const CONCURRENCY = 8, SESSIONS = 20, BUDGET_MS = 20_000;
/* FMP's names for five of the eleven sectors → the words the rest of the site uses. */
const FMP_SECTOR: Record<string, string> = { 'Consumer Cyclical': 'Consumer Discretionary', 'Consumer Defensive': 'Consumer Staples', 'Basic Materials': 'Materials', 'Financial Services': 'Financials', Healthcare: 'Health Care' };

export function sectorOf(p: { sector?: unknown; isEtf?: unknown; isFund?: unknown } | null | undefined): string | null {
  if (!p) return null;
  if (p.isEtf || p.isFund) return 'ETF';
  const raw = typeof p.sector === 'string' ? p.sector.trim() : '';
  const s = toCanonicalSector(FMP_SECTOR[raw] ?? raw);
  return s === 'Other' ? null : s;
}

async function fetchSector(t: string, key: string): Promise<string | null> {
  try {
    const r = await fetch(`https://financialmodelingprep.com/stable/profile?symbol=${encodeURIComponent(t.replace(/\./g, '-'))}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    const j = r.ok ? await r.json() : null;
    return sectorOf(Array.isArray(j) ? j[0] : null);
  } catch { return null; }
}

async function fetchAvgVol(t: string): Promise<number | null> {
  try {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const back = (n: number) => new Date(Date.parse(today + 'T12:00:00Z') - n * 86_400_000).toISOString().slice(0, 10);
    const r = await compatFetch(`/v2/aggs/ticker/${encodeURIComponent(t)}/range/1/day/${back(45)}/${back(1)}?adjusted=true&sort=asc&limit=60`);
    if (!r.ok) return null;
    const j = await r.json();
    const v: number[] = (Array.isArray(j?.results) ? j.results : []).map((b: { v?: number }) => b.v ?? 0).slice(-SESSIONS);
    const a = v.length >= 10 ? v.reduce((x, y) => x + y, 0) / v.length : 0;
    return a > 0 ? Math.round(a) : null;
  } catch { return null; }
}

/** Fill `sector` and `avgVol` on every row, in place; null when unknown. `prev`: the same day's previous run, reused. Never throws. */
export async function addMeta(p: CatalystsPayload, prev: CatalystsPayload | null, look = { sector: fetchSector, avgVol: fetchAvgVol }): Promise<void> {
  const key = (process.env.FMP_API_KEY || '').trim();
  const had = new Map([...(prev?.ranked ?? []), ...(prev?.passed ?? [])].map(r => [r.ticker, r]));
  const rows: CatalystItem[] = [...p.ranked, ...p.passed];
  for (const r of rows) { const h = had.get(r.ticker); r.sector = h?.sector ?? null; r.avgVol = h?.avgVol ?? null; }
  if (!key) return;
  const t0 = Date.now(), todo = rows.filter(r => !r.sector || !r.avgVol);
  for (let i = 0; i < todo.length && Date.now() - t0 < BUDGET_MS; i += CONCURRENCY) {
    await Promise.all(todo.slice(i, i + CONCURRENCY).map(async r => {
      const [s, a] = await Promise.all([r.sector ? r.sector : look.sector(r.ticker, key), r.avgVol ? r.avgVol : look.avgVol(r.ticker)]);
      r.sector = s; r.avgVol = a;
    }));
  }
}
