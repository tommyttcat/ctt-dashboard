// app/api/admin/chart/calls/route.ts — Baxtor's own calls (lib/voice/calls). Admin cookie only.
//
// GET → { day, swing, recent, left }, scoring whatever has finished (lib/platScore has the cost). Runs when the owner asks or opens it: no cron, no timer.
// POST: one call → { saved }. The first on a stock each day is kept. 1 KV write (~400 bytes). Flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etDateString, nextTradingDay } from '@/lib/marketCalendar';
import { recKey } from '@/lib/platLog';
import { scoreLog } from '@/lib/platScore';
import { CALLS_KEY, readCall } from '@/lib/voice/calls';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const headers = { 'Cache-Control': 'no-store' };
const admin = async () => !!(await verifySession((await cookies()).get(SESSION_COOKIE)?.value))?.isAdmin;

export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers });
  try { return NextResponse.json(await scoreLog(CALLS_KEY), { headers }); } catch { return NextResponse.json({ error: 'The results could not be read. Try again.' }, { status: 502, headers }); }
}
export async function POST(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers });
  const today = etDateString(), rec = readCall(await req.json().catch(() => null), Date.now(), [today, nextTradingDay(today)]);
  if (!rec) return NextResponse.json({ error: 'not a call' }, { status: 400, headers });
  if (process.env.VERCEL_ENV !== 'production') return NextResponse.json({ saved: false }, { headers });   // local dev is wired to the live store
  try { return NextResponse.json({ saved: (await kv.hsetnx(CALLS_KEY, recKey((rec.day ?? rec.swing)!.on, rec.s, rec.live), rec)) === 1 }, { headers }); } catch { return NextResponse.json({ error: 'not saved' }, { status: 502, headers }); }
}
