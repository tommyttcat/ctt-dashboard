// app/api/admin/chart/favorites/route.ts — the owner's Favorites watchlist on the CTT chart. Admin cookie only.
//
// GET → { tickers }         PUT { tickers } → saves the list (the whole list, in order)
//
// Stored in one KV key (chart_favorites_v1), at most 200 tickers. Cost: 1 KV read when the chart page
// opens, 1 write per add / remove (⌥W, the star, the × on a row). Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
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

export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  const v = await kv.get<{ tickers: string[] }>(KEY);
  return NextResponse.json({ tickers: Array.isArray(v?.tickers) ? v!.tickers : [] }, { headers: NO_STORE });
}

export async function PUT(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  const body = await req.json().catch(() => null) as { tickers?: unknown } | null;
  if (!body || !Array.isArray(body.tickers) || body.tickers.length > MAX) return NextResponse.json({ error: 'list looks wrong' }, { status: 400, headers: NO_STORE });
  const tickers = Array.from(new Set(body.tickers.map(t => String(t).trim().toUpperCase())));
  if (!tickers.every(t => TICKER.test(t))) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: NO_STORE });
  await kv.set(KEY, { tickers, at: Date.now() });
  return NextResponse.json({ tickers }, { headers: NO_STORE });
}
