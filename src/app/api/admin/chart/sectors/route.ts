// app/api/admin/chart/sectors/route.ts — the TapeDeck Sectors card: industry groups and top stocks (lib/chart/sectorGroups; owner,
// 24 Dec 2026). Admin cookie only.
//
// Cost (measured 24 Dec 2026): the member list is one FMP screener call a day (~0.9 MB raw, ~70 KB kept in Next's cache); prices are
// batch-quote-short for ~1,400 names, ~137 KB a pull, kept 45 s in this instance. The card asks once a minute while open and in sight:
// ~1-2 GB of FMP a month of the 150 GB plan (before the open a second call for the pre-market trades doubles it). No KV, no Webull. Owner only.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { unstable_cache } from 'next/cache';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { FLOOR, membersOf, sectorBlocks, type Px, type ScreenRow, type SectorBlock } from '@/lib/chart/sectorGroups';

export const maxDuration = 30;
const NO_STORE = { 'Cache-Control': 'no-store' };

async function fmp<T>(path: string, ms: number): Promise<T[]> {
  const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${(process.env.FMP_API_KEY || '').trim()}`, { cache: 'no-store', signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`FMP ${r.status}`);
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('FMP: not a list');
  return j as T[];
}
const members = unstable_cache(async () => {
  const m = membersOf(await fmp<ScreenRow>(`company-screener?marketCapMoreThan=${FLOOR.cap}&priceMoreThan=${FLOOR.price}&isEtf=false&isFund=false&isActivelyTrading=true&exchange=NASDAQ,NYSE,AMEX&limit=5000`, 20_000));
  if (m.length < 500) throw new Error(`only ${m.length} companies`);   // never keep a broken list for a day
  return m;
}, ['chart-sector-members-v1'], { revalidate: 86_400 });

const etOf = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, m: (+p.hour % 24) * 60 + +p.minute };
};
async function chunks<T>(path: string, syms: string[]): Promise<T[]> {
  const parts: string[][] = [];
  for (let i = 0; i < syms.length; i += 300) parts.push(syms.slice(i, i + 300));
  return (await Promise.all(parts.map(p => fmp<T>(`${path}?symbols=${p.join(',')}`, 8_000)))).flat();
}

async function build(): Promise<{ at: number; pre: boolean; sectors: SectorBlock[] }> {
  const list = await members(), syms = list.map(m => m.t), now = Date.now(), n = etOf(now), early = n.m >= 240 && n.m < 570;
  const [quotes, trades] = await Promise.all([
    chunks<{ symbol: string; price: number; change: number }>('batch-quote-short', syms),
    early ? chunks<{ symbol: string; price: number; timestamp: number }>('batch-aftermarket-trade', syms).catch(() => []) : [],
  ]);
  const day = new Map<string, Px>(), pre = new Map<string, Px>();
  for (const q of quotes) if (q.price > 0 && Number.isFinite(q.change) && q.price > q.change) day.set(q.symbol, { price: q.price, pct: (q.change / (q.price - q.change)) * 100 });
  // Before the open: today's pre-market trade against the last close. Few of them (a holiday, 4:00 am) → the last session's move stays.
  for (const t of trades) {
    const c = day.get(t.symbol)?.price, at = etOf(t.timestamp);
    if (c && t.price > 0 && at.day === n.day && at.m >= 240) pre.set(t.symbol, { price: t.price, pct: (t.price / c - 1) * 100 });
  }
  const usePre = pre.size >= syms.length * 0.2;
  return { at: now, pre: usePre, sectors: sectorBlocks(list, usePre ? pre : day) };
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
