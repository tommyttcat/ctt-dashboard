// app/api/admin/chart/ripster/route.ts — the Ripster Breadth panel's data (lib/breadth/ripster), admin cookie only.
// 1 KV GET; browser-cached 60 s; the panel asks once a minute while it is open (lib/poll pauses hidden tabs).
// Private, never on the CDN: only the owner opens TapeDeck, so it is flat in subscribers.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { RIPSTER_KEY, type Ripster } from '@/lib/breadth/ripster';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const r = await kv.get<Ripster>(RIPSTER_KEY);
  return NextResponse.json({ ripster: r ?? null }, { headers: { 'Cache-Control': 'private, max-age=60' } });
}
