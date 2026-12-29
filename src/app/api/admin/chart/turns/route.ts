// app/api/admin/chart/turns/route.ts — confirmed reversals on the last finished 5-minute bar for up to five Favorites whose charts
// are not open (owner, 29 Dec 2026: "alerts should be on favorites too"). Admin cookie only. GET ?s=NVDA,AMD → { turns: TurnEvent[] }
//
// Cost: per ticker, one Webull bar call (lib/chart/feed, the chart's own bars, so the marks match). Callers send five tickers every 20 s
// and each ticker once a 5-minute bar: at most 15 Webull calls a minute of the 60 it allows. The answer for a finished bar is kept in
// this warm function, so the phone and the computer share it when they land on the same one. No KV. Owner only, so flat in users.
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { feedBars } from '@/lib/chart/feed';
import { turnScan } from '@/lib/chart/turnScan';
import type { TurnEvent } from '@/lib/chart/turnWatch';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const NO_STORE = { 'Cache-Control': 'no-store' }, TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const known = new Map<string, { bar: number; turn: TurnEvent | null }>();

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  const syms = [...new Set((req.nextUrl.searchParams.get('s') || '').toUpperCase().split(',').filter(s => TICKER.test(s)))].slice(0, 5);
  const now = Date.now(), bar = Math.floor(now / 300_000), failed: string[] = [];
  const turns = await Promise.all(syms.map(async s => {
    const k = known.get(s);
    if (k?.bar === bar) return k.turn;
    try {
      const f = await feedBars(s, '5m');
      if (!f.bars.length) { failed.push(s); return null; }
      const turn = turnScan(s, f.bars, now);
      known.set(s, { bar, turn });
      return turn;
    } catch { failed.push(s); return null; }
  }));
  if (failed.length) console.error('[admin/chart/turns] no bars', failed.join(','));
  return NextResponse.json({ turns: turns.filter(Boolean), failed }, { headers: NO_STORE });
}
