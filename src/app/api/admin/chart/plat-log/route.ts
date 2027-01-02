// app/api/admin/chart/plat-log/route.ts — how the Plan a Trade verdicts turned out (lib/platLog). Admin cookie only.
//
// GET → { day, swing, recent, left }. Scores whatever has finished since the last look, writes it back, returns the counts.
//
// Cost (26 Dec 2026, measured): 1 KV read, 1 KV write only when something was scored. FMP once per plan: 11 KB for the day's
// 5-minute bars, 2.5 KB of daily bars and 0.8 KB of splits for a swing. No cron, no timer: runs when the owner opens it.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { PLAT_LOG_KEY } from '@/lib/platLog';
import { scoreLog } from '@/lib/platScore';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers });
  try { return NextResponse.json(await scoreLog(PLAT_LOG_KEY), { headers }); } catch { return NextResponse.json({ error: 'The results could not be read. Try again.' }, { status: 502, headers }); }
}
