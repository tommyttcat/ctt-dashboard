// app/api/admin/chart/replay/route.ts — the Trading Desk's suggestion for one ticker (lib/tradePlan) and its replay odds
// (lib/timeMachine). Admin cookie only.
//
// GET ?s=SOXL → { s, name, basis, day, asIf, from, close, minute, closeMin, earnings, plan: Suggestion, r: Replay }
//
// Cost (26 Dec 2026, measured): FMP's 5-minute history returns 6 sessions a call (60 KB), so 13 calls plus a quote, about
// 700 KB of the 150 GB a month, per press of the button. No KV, no Webull. Browser-cached 1 minute. Admin-only: flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etMinuteNow } from '@/lib/scans/checklist';
import { etDateString, isTradingDay, nextTradingDay, rthClose } from '@/lib/marketCalendar';
import { FULL_DAY, MIN_DAYS, fullSessions, replay } from '@/lib/timeMachine';
import { suggest } from '@/lib/tradePlan';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Row = { date: string; open: number; high: number; low: number; close: number };
type Quote = { price?: number; open?: number; previousClose?: number; name?: string };
const BASE = 'https://financialmodelingprep.com/stable/';
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
const clock = (bar: number) => { const m = 570 + bar * 5, h = Math.floor(m / 60); return `${h > 12 ? h - 12 : h}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return bad('unauthorized', 401);
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return bad('That ticker looks wrong.');
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) return bad('No price feed key.', 502);

  const today = etDateString(), min = etMinuteNow(), open = isTradingDay(today) && min >= 575 && min < rthClose(today);
  const next = isTradingDay(today) && min < 575 ? today : nextTradingDay(today);   // the session a plan made now is for
  const day = open ? today : next;
  const endBar = Math.min(FULL_DAY, (rthClose(day) - 570) / 5);
  const startBar = open ? Math.floor((min - 570) / 5) + 1 : 6;   // market shut: as if entered at 10:00
  if (endBar - startBar < 3) return bad('Too close to the close for a day trade. Try again after the bell.');

  const get = async (path: string): Promise<unknown[]> => {
    try { const r = await fetch(`${BASE}${path}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) }); const j = r.ok ? await r.json() : []; return Array.isArray(j) ? j : []; } catch { return []; }
  };
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10), t0 = Date.parse(today);
  const [quotes, dates, ...pages] = await Promise.all([
    get(`quote?symbol=${s}`),
    fetch(new URL('/api/earnings/upcoming', req.nextUrl.origin), { signal: AbortSignal.timeout(5000) }).then(r => r.json()).then(j => [j?.dates?.[s] ?? null]).catch(() => [null]),
    ...Array.from({ length: 13 }, (_, i) => { const to = t0 - i * 7 * 864e5; return get(`historical-chart/5min?symbol=${s}&from=${iso(to - 6 * 864e5)}&to=${iso(to)}`); }),
  ]);
  const q = quotes[0] as Quote | undefined, rows = pages.flat() as Row[];
  if (!q?.price || !rows.length) return bad(`No prices found for ${s}.`, 404);

  /* Every full session, today's included once it is over; the replay pool. The suggestion reads the days before the one its
     price belongs to: today when open, else the last session (its open, and the close before it). */
  const over = isTradingDay(today) && min >= rthClose(today);
  const pool = fullSessions(rows, over ? '9999' : today);
  if (pool.size < MIN_DAYS) return bad(`Only ${pool.size} full days of 5-minute prices for ${s}. It needs ${MIN_DAYS}.`, 422);
  const lastDate = rows.reduce((a, r) => (r.date > a ? r.date : a), '').slice(0, 10), basis = open ? today : lastDate;
  const first = rows.filter(r => r.date.startsWith(basis)).reduce<Row | null>((a, r) => (!a || r.date < a.date ? r : a), null);
  const before = new Map([...pool].filter(([d]) => d < basis));
  const prior = [...before.values()].pop()?.[FULL_DAY - 1][5];
  if (prior && q.previousClose && Math.abs(q.previousClose / prior - 1) > 0.2) return bad(`${s}’s price history does not line up with today’s price, probably after a split. No suggestion.`, 422);
  const plan = suggest({ sessions: before, price: q.price, open: (open ? q.open : first?.open) ?? first?.open ?? 0, prevClose: q.previousClose, startBar, endBar });
  if (!plan) return bad(`Not enough to go on for ${s} right now.`, 422);
  const r = replay({ sessions: pool, entry: plan.entry, stop: plan.stop, target: plan.target, startBar, endBar });
  if (!r) return bad('This plan could not be replayed.', 422);

  const e = dates[0] as string | null, soon = e && (e === day || e === nextTradingDay(day)) ? e : null;
  return NextResponse.json(
    { s, name: q.name ?? '', basis, day, asIf: !open, from: clock(startBar), close: clock(endBar), minute: open ? min : null, closeMin: rthClose(day), earnings: soon, plan, r },
    { headers: { 'Cache-Control': 'private, max-age=60' } },
  );
}
