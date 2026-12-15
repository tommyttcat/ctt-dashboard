// app/api/admin/chart/search/route.ts — the CTT chart's ticker search: symbols and company names as you type (owner, 15 Dec 2026:
// "when typing a stock, this should list names"). Admin cookie only.
//
// GET ?q=MU → { results: [{ s, name }] }, at most 10, US listings only (NASDAQ, NYSE, AMEX, CBOE): the exact ticker first, then
// tickers starting with the text (shortest first), then companies whose name matches (from 2 letters).
// Cost: FMP search-symbol + search-name, one call each per lookup (a few KB), no KV. The browser keeps an answer a day, and the
// chart asks only after typing pauses. Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const US = new Set(['NASDAQ', 'NYSE', 'AMEX', 'CBOE']);
type Hit = { symbol?: string; name?: string; exchange?: string };

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const q = (req.nextUrl.searchParams.get('q') || '').trim().slice(0, 40);
  if (!q || !/^[A-Za-z0-9 .&'\-]+$/.test(q)) return NextResponse.json({ results: [] });
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) return NextResponse.json({ results: [] }, { headers: { 'Cache-Control': 'no-store' } });
  const ask = (ep: string) => fetch(`https://financialmodelingprep.com/stable/${ep}?query=${encodeURIComponent(q)}&limit=50&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    .then(r => (r.ok ? r.json() : [])).then(j => (Array.isArray(j) ? (j as Hit[]) : [])).catch(() => [] as Hit[]);
  const [bySym, byName] = await Promise.all([ask('search-symbol'), q.length >= 2 ? ask('search-name') : Promise.resolve([] as Hit[])]);
  const Q = q.toUpperCase();
  const us = (h: Hit) => !!h.symbol && US.has(String(h.exchange ?? '').toUpperCase()) && /^[A-Z][A-Z0-9.\-]{0,9}$/.test(h.symbol);
  const seen = new Set<string>(), out: { s: string; name: string | null }[] = [];
  const add = (h: Hit) => { const s = h.symbol!.toUpperCase(); if (seen.has(s) || out.length >= 10) return; seen.add(s); out.push({ s, name: typeof h.name === 'string' ? h.name.slice(0, 80) : null }); };
  const syms = bySym.filter(us);
  syms.filter(h => h.symbol!.toUpperCase() === Q).forEach(add);
  syms.filter(h => h.symbol!.toUpperCase().startsWith(Q)).sort((a, b) => a.symbol!.length - b.symbol!.length).forEach(add);
  byName.filter(us).forEach(add);
  return NextResponse.json({ results: out }, { headers: { 'Cache-Control': 'private, max-age=86400' } });
}
