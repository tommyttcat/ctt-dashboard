// app/api/admin/chart/runners/route.ts — TapeDeck's Low-Price Runners list (lib/scans/runners; owner, 26 Dec 2026). Admin cookie only.
//
// Cost: one small KV GET at most every 45 s per instance, only while TapeDeck is open and in sight (it asks once a minute).
// Usual volume + fund check: two FMP reads per name (~4 KB), kept for the day. Owner only.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { unstable_cache } from 'next/cache';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { finishRunners, RUNNERS_KEY, type Runner, type RunnerInfo, type RunnersStored } from '@/lib/scans/runners';

export const maxDuration = 30;
const NO_STORE = { 'Cache-Control': 'no-store' };

async function fmp<T>(path: string): Promise<T[]> {
  const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${(process.env.FMP_API_KEY || '').trim()}`, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  if (!r.ok) throw new Error(`FMP ${r.status}`);
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('FMP: not a list');
  return j as T[];
}

/** `day` = the list's session: the average stops the day before it, so today's spike never counts as usual. A failed read throws, so it isn't cached. */
const infoOf = unstable_cache(async (t: string, day: string): Promise<RunnerInfo> => {
  const back = (n: number) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const [bars, prof] = await Promise.all([
    fmp<{ date: string; volume: number }>(`historical-price-eod/light?symbol=${encodeURIComponent(t)}&from=${back(45)}&to=${back(1)}`),
    fmp<{ isEtf?: boolean; isFund?: boolean }>(`profile?symbol=${encodeURIComponent(t)}`),
  ]);
  const v = bars.filter(b => b.date < day).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20).map(b => b.volume || 0);
  return { avg: v.length < 10 ? null : v.reduce((x, y) => x + y, 0) / v.length || null, fund: !!(prof[0]?.isEtf || prof[0]?.isFund) };
}, ['chart-runner-info-v1'], { revalidate: 86_400 });

async function build(): Promise<{ at: number | null; rows: (Runner & { rvol: number })[] }> {
  const s = await kv.get<RunnersStored>(RUNNERS_KEY);
  if (!s?.at || !Array.isArray(s.rows)) return { at: null, rows: [] };
  const day = new Date(s.at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), info: Record<string, RunnerInfo> = {};
  await Promise.all(s.rows.map(async r => { try { info[r.t] = await infoOf(r.t, day); } catch { /* left out until the next minute */ } }));
  return { at: s.at, rows: finishRunners(s, info) };
}

let memo: { at: number; p: ReturnType<typeof build> } | null = null;
export async function GET() {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (!memo || Date.now() - memo.at > 45_000) {
    const mine = { at: Date.now(), p: build() };
    memo = mine;
    mine.p.catch(() => { if (memo === mine) memo = null; });
  }
  try { return NextResponse.json(await memo.p, { headers: NO_STORE }); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 502, headers: NO_STORE }); }
}
