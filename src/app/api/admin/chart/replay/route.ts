// app/api/admin/chart/replay/route.ts — the Trading Desk's Time Machine (lib/timeMachine). Admin cookie only.
//
// GET ?s=NVDA&entry=&stop=&target= → { s, from, asIf, close, dayRange, r: Replay }
//
// Cost (26 Dec 2026, measured): FMP's 5-minute history returns 6 sessions a call (60 KB), so 13 calls, about 700 KB of
// the 150 GB a month, per press of the button. No KV, no Webull. Browser-cached 5 minutes. Admin-only: flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etMinuteNow } from '@/lib/scans/checklist';
import { etDateString, isTradingDay, nextTradingDay, rthClose } from '@/lib/marketCalendar';
import { FULL_DAY, MIN_DAYS, fullSessions, planProblem, replay } from '@/lib/timeMachine';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Row = { date: string; open: number; high: number; low: number; close: number };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
const clock = (bar: number) => { const m = 570 + bar * 5, h = Math.floor(m / 60); return `${h > 12 ? h - 12 : h}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return bad('unauthorized', 401);
  const q = req.nextUrl.searchParams, s = (q.get('s') || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return bad('That ticker looks wrong.');
  const [entry, stop, target] = ['entry', 'stop', 'target'].map(k => Number(q.get(k)));
  const problem = planProblem(entry, stop, target);
  if (problem) return bad(problem);

  /* Market open: from the next 5-minute bar. Shut: as if entered at 10:00 on the next session. */
  const today = etDateString(), min = etMinuteNow(), open = isTradingDay(today) && min >= 570 && min < rthClose(today);
  const day = open || (isTradingDay(today) && min < 570) ? today : nextTradingDay(today);
  const endBar = Math.min(FULL_DAY, (rthClose(day) - 570) / 5);
  const startBar = open ? Math.floor((min - 570) / 5) + 1 : 6;
  if (endBar - startBar < 2) return bad('Too close to the close to replay today.');

  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) return bad('No price feed key.', 502);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10), t0 = Date.parse(today);
  const pages = await Promise.all(Array.from({ length: 13 }, (_, i) => {
    const to = t0 - (i * 7 + 1) * 864e5;
    return fetch(`https://financialmodelingprep.com/stable/historical-chart/5min?symbol=${s}&from=${iso(to - 6 * 864e5)}&to=${iso(to)}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
      .then(r => (r.ok ? r.json() : [])).then(j => (Array.isArray(j) ? (j as Row[]) : [])).catch(() => [] as Row[]);
  }));
  const sessions = fullSessions(pages.flat(), today);
  if (sessions.size < MIN_DAYS) return bad(`Only ${sessions.size} full days of 5-minute prices for ${s}. It needs ${MIN_DAYS}.`, 422);
  const r = replay({ sessions, entry, stop, target, startBar, endBar });
  if (!r) return bad('This plan could not be replayed.', 422);

  /* How far it usually travels from there to the close (the bigger side, middle day), in dollars at this entry. */
  const moves = [...sessions.values()].map(d => { const e = d[startBar - 1][5], rest = d.slice(startBar, endBar); return Math.max(Math.max(...rest.map(b => b[3])) / e - 1, 1 - Math.min(...rest.map(b => b[4])) / e); }).sort((a, b) => a - b);
  return NextResponse.json(
    { s, from: clock(startBar), asIf: !open, close: clock(endBar), dayRange: moves[moves.length >> 1] * entry, minute: open ? min : null, closeMin: rthClose(day), r },
    { headers: { 'Cache-Control': 'private, max-age=300' } },
  );
}
