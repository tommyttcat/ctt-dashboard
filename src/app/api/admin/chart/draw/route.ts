// app/api/admin/chart/draw/route.ts — the owner's chart drawings, synced phone ↔ desktop.
//
// GET ?s=NVDA → { s, items }      POST { s, items } → saves the whole set for that ticker.
//
// One KV key per ticker (chart_draw_v1:<TICKER>). Cost: 1 read per ticker opened, 1 write per
// saved edit (the page debounces). Admin cookie only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { cleanDrawings, drawKey, type Drawing } from '@/lib/chart/drawings';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

async function admin() {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return !!session?.isAdmin;
}

export async function GET(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const items = (await kv.get<Drawing[]>(drawKey(s))) ?? [];
  return NextResponse.json({ s, items }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null) as { s?: string; items?: unknown } | null;
  const s = String(body?.s ?? '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const items = cleanDrawings(body?.items);
  if (items.length) await kv.set(drawKey(s), items);
  else await kv.del(drawKey(s));
  return NextResponse.json({ s, items }, { headers: { 'Cache-Control': 'no-store' } });
}
