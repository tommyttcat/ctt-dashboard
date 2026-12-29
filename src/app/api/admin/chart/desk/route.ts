// app/api/admin/chart/desk/route.ts — TapeDeck's Trading Desk (lib/deskLive builds it; the rules are in lib/desk and lib/deskPre).
// Admin cookie only. Every 5 minutes all day while TapeDeck is open (lib/chart/deskFeed); browser-cached 60 s. Costs: lib/deskLive.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { readDesk } from '@/lib/deskLive';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    return NextResponse.json(await readDesk(req.nextUrl.origin), { headers: { 'Cache-Control': 'private, max-age=60' } });
  } catch {
    return NextResponse.json({ error: 'read failed' }, { status: 500 });
  }
}
