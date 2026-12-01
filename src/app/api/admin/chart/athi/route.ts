// app/api/admin/chart/athi/route.ts — the CTT chart's ATHI / ATLO pane data (lib/breadth/athi), admin cookie only.
//
//   ?d=YYYY-MM-DD   one session's samples (1 KV LRANGE). A past day never changes: browser-cached a day.
//                   Today: browser-cached 30 s; the pane asks once a minute while it is open.
//   ?daily=1        the closed days (1 KV HGETALL of athi_daily_v2), browser-cached 5 min.
// Private, never on the CDN: only the owner opens the chart, so it is flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { ATHI_DAILY_HASH, athiDayKey, decodeSample, decodeDaily, type Sample, type DailyPoint } from '@/lib/breadth/athi';

export const dynamic = 'force-dynamic';

const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  if (req.nextUrl.searchParams.get('daily')) {
    const raw = await kv.hgetall<Record<string, string>>(ATHI_DAILY_HASH);
    const byDay = new Map<string, DailyPoint>();
    for (const [d, v] of Object.entries(raw ?? {})) { const p = decodeDaily(`${d},${v}`); if (p) byDay.set(p.d, p); }
    return NextResponse.json({ days: [...byDay.values()].sort((a, b) => (a.d < b.d ? -1 : 1)) }, { headers: { 'Cache-Control': 'private, max-age=300' } });
  }

  const d = req.nextUrl.searchParams.get('d') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return NextResponse.json({ error: 'date looks wrong' }, { status: 400 });
  const raw = await kv.lrange<string>(athiDayKey(d), 0, -1);
  const samples = (raw ?? []).map(x => decodeSample(String(x))).filter((s): s is Sample => !!s);
  const today = d === etDay(Date.now());
  return NextResponse.json({ d, samples }, { headers: { 'Cache-Control': today ? 'private, max-age=30' : 'private, max-age=86400' } });
}
