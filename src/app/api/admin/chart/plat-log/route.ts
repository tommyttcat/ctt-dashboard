// app/api/admin/chart/plat-log/route.ts — how the Plan a Trade verdicts turned out (lib/platLog). Admin cookie only.
//
// GET → { day, swing, recent, left }. Scores whatever has finished since the last look, writes it back, returns the counts.
//
// Cost (26 Dec 2026, measured): 1 KV read, 1 KV write only when something was scored. FMP once per plan: 11 KB for the day's
// 5-minute bars, 2.5 KB of daily bars and 0.8 KB of splits for a swing. No cron, no timer: runs when the owner opens it.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etMinuteNow } from '@/lib/scans/checklist';
import { etDateString, rthClose } from '@/lib/marketCalendar';
import { PLAT_LOG_KEY, dedupe, due, settle, tally, type PlatRec } from '@/lib/platLog';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const MAX = 15;   // scored per look, so a backlog never runs out of time

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers });
  let all: Record<string, PlatRec>;
  try { all = (await kv.hgetall<Record<string, PlatRec>>(PLAT_LOG_KEY)) ?? {}; } catch { return NextResponse.json({ error: 'The results could not be read. Try again.' }, { status: 502, headers }); }

  const today = etDateString(), min = etMinuteNow(), over = (d: string) => d < today || (d === today && min >= rthClose(d) + 15);
  const todo = Object.entries(all).filter(([, r]) => due(r.day, over) || due(r.swing, over));
  const key = (process.env.FMP_API_KEY || '').trim();
  const get = async (path: string): Promise<Record<string, unknown>[] | null> => {
    try { const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) }); const j = r.ok ? await r.json() : null; return Array.isArray(j) ? j : null; } catch { return null; }
  };
  const saved: Record<string, PlatRec> = {};
  await Promise.all(todo.slice(0, MAX).map(async ([k, r]) => { const n = await settle(r, get, over); if (n) all[k] = saved[k] = n; }));
  if (Object.keys(saved).length && process.env.VERCEL_ENV === 'production') await kv.hset(PLAT_LOG_KEY, saved).catch(() => {});

  const recs = dedupe(all).sort((a, b) => b.at - a.at);
  return NextResponse.json({ day: tally(recs, 'day'), swing: tally(recs, 'swing'), recent: recs.slice(0, 12), left: Math.max(0, todo.length - MAX) }, { headers });
}
