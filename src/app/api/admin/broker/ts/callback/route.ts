// GET /api/admin/broker/ts/callback — TradeStation sends the owner back here after sign-in.
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard, redirectUri } from '@/lib/broker/guard';
import { exchangeCode } from '@/lib/broker/tradestation';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const denied = await brokerGuard(req, false);
  if (denied) return denied;
  const code = req.nextUrl.searchParams.get('code'), state = req.nextUrl.searchParams.get('state');
  const back = new URL('/admin/chart', req.nextUrl.origin);
  if (!code || !state || state !== req.cookies.get('ts_oauth_state')?.value) {
    back.searchParams.set('broker', 'failed');
    return NextResponse.redirect(back);
  }
  try {
    await exchangeCode(code, redirectUri(req));
    back.searchParams.set('broker', 'connected');
  } catch (e) {
    console.error('[broker/ts/callback]', (e as Error).message);
    back.searchParams.set('broker', 'failed');
  }
  const res = NextResponse.redirect(back);
  res.cookies.delete('ts_oauth_state');
  return res;
}
