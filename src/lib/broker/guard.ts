// lib/broker/guard.ts — every broker route: admin cookie, and (for anything that trades) a same-origin
// request, so another site can't make the owner's browser send an order.
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const NO_STORE = { 'Cache-Control': 'no-store' };

export async function brokerGuard(req: NextRequest, write: boolean): Promise<NextResponse | null> {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (write) {
    const origin = req.headers.get('origin');
    if (!origin || new URL(origin).host !== req.nextUrl.host) return NextResponse.json({ error: 'cross-site request refused' }, { status: 403, headers: NO_STORE });
  }
  return null;
}

/** The OAuth redirect URI: this deployment's own callback (register it on the TradeStation API key). */
export const redirectUri = (req: NextRequest) => `${req.nextUrl.origin}/api/admin/broker/ts/callback`;
