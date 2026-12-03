// app/api/admin/chart/favorites/route.ts — the owner's Favorites watchlist on the CTT chart. Admin cookie only.
//
// GET → { tickers, flags }     PUT { tickers } → saves Favorites (the whole list, in order)
//                              PUT { flag: { t, color } } → that stock's colour, null = none (lib/chart/flags)
// Each PUT keeps the other half as stored, so a page opened before the colours existed can't erase them.
//
// Stored in one KV key (chart_favorites_v1), at most 200 tickers. Cost: 1 KV read when the chart page
// opens, 1 read + 1 write per star / flag change. Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { cleanFlags, isFlag, withFlag } from '@/lib/chart/flags';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const KEY = 'chart_favorites_v1';
const MAX = 200;
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };

async function admin() {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return !!session?.isAdmin;
}

async function stored() {
  const v = await kv.get<{ tickers?: unknown; flags?: unknown }>(KEY);
  return { tickers: Array.isArray(v?.tickers) ? (v!.tickers as string[]) : [], flags: cleanFlags(v?.flags) };
}

export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  return NextResponse.json(await stored(), { headers: NO_STORE });
}

export async function PUT(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: NO_STORE });
  const body = await req.json().catch(() => null) as { tickers?: unknown; flag?: { t?: unknown; color?: unknown } } | null;
  if (!body) return bad('list looks wrong');
  let tickers: string[] | null = null;
  if (body.tickers !== undefined) {
    if (!Array.isArray(body.tickers) || body.tickers.length > MAX) return bad('list looks wrong');
    tickers = Array.from(new Set(body.tickers.map(t => String(t).trim().toUpperCase())));
    if (!tickers.every(t => TICKER.test(t))) return bad('ticker looks wrong');
  }
  const t = body.flag ? String(body.flag.t ?? '').trim().toUpperCase() : null, color = body.flag?.color ?? null;
  if (t != null && (!TICKER.test(t) || (color !== null && !isFlag(color)))) return bad('flag looks wrong');
  if (!tickers && t == null) return bad('nothing to save');
  const cur = await stored();
  const flags = t != null ? withFlag(cur.flags, t, isFlag(color) ? color : null) : cur.flags;
  if (Object.keys(flags).length > MAX) return bad('too many flagged');
  const next = { tickers: tickers ?? cur.tickers, flags };
  await kv.set(KEY, { ...next, at: Date.now() });
  return NextResponse.json(next, { headers: NO_STORE });
}
