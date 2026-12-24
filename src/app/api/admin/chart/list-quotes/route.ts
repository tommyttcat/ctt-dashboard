// app/api/admin/chart/list-quotes/route.ts — the TapeDeck watchlists' prices every 2 s (owner, 9 Dec 2026: "how do we make these
// realtime?" → "Yes, 2 seconds"). Admin cookie only. One FMP call for up to 100 tickers:
//   9:30-16:00 ET  batch-quote-short — price and the day's volume (~75 bytes a ticker, measured 9 Dec 2026; the full quote is ~400)
//   4:00-9:30, 16:00-20:00 ET  batch-aftermarket-trade — the last pre / post trade (~90 bytes a ticker), today's only
// Webull's /api/live-quotes (every 30 s) stays the base: yesterday's close, the regular close, overnight. This only moves the price.
//
// Cost (measured sizes, 9 Dec 2026): a 100-name list ≈ 7.5 KB of FMP a call; every 2 s for 16 h ≈ 216 MB a day, ~4.5 GB a month of
// the 150 GB plan if a list is on screen all session. Hidden tabs ask nothing (lib/poll). No cache (each answer is 2 s old at most),
// no KV, no Webull. Owner only, so flat in users.

import { closeMinutes } from '@/lib/marketCalendar';
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };

/** ET calendar day and minute of a moment. */
function et(ms: number): { day: string; m: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, m: (+p.hour % 24) * 60 + +p.minute };
}

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  const syms = Array.from(new Set((req.nextUrl.searchParams.get('s') || '').toUpperCase().split(',').map(x => x.trim()).filter(x => TICKER.test(x)))).slice(0, 100);
  const key = (process.env.FMP_API_KEY || '').trim();
  const now = Date.now(), n = et(now);
  const { close, postEnd } = closeMinutes(new Date(now));
  const phase = n.m >= 570 && n.m < close ? 'rth' : n.m >= 240 && n.m < 570 ? 'pre' : n.m >= close && n.m < postEnd ? 'post' : null;
  if (!syms.length || !key || !phase) return NextResponse.json({ phase, quotes: {} }, { headers: NO_STORE });
  const path = phase === 'rth' ? 'batch-quote-short' : 'batch-aftermarket-trade';
  const r = await fetch(`https://financialmodelingprep.com/stable/${path}?symbols=${syms.join(',')}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  const quotes: Record<string, { p: number; v?: number }> = {};
  for (const q of Array.isArray(j) ? j : []) {
    const p = Number(q?.price), s = String(q?.symbol ?? '');
    if (!s || !(p > 0)) continue;
    if (phase === 'rth') { const v = Number(q?.volume); quotes[s] = v > 0 ? { p, v } : { p }; continue; }
    // Before the open the last extended trade may be last night's: only today's pre-market (or, after 4 pm, today's post) counts.
    const t = Number(q?.timestamp);
    if (!(t > 0)) continue;
    const at = et(t);
    if (at.day === n.day && (phase === 'pre' ? at.m >= 240 && at.m < 570 : at.m >= close)) quotes[s] = { p };
  }
  return NextResponse.json({ phase, quotes }, { headers: NO_STORE });
}
