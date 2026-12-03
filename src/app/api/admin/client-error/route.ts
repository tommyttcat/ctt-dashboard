// app/api/admin/client-error/route.ts — a crash on TapeDeck, written to the server log (3 Dec 2026: the iPad's "This page couldn't
// load" could not be seen from here). Admin cookie + same origin. No KV, nothing stored, nothing sent on.
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard, NO_STORE } from '@/lib/broker/guard';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const bad = await brokerGuard(req, true);
  if (bad) return bad;
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  const t = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').slice(0, n);
  console.error('[tapedeck/crash]', t(b?.kind, 20), '|', t(b?.message, 300), '|', t(b?.stack, 900), '|', t(b?.size, 40), '|', t(req.headers.get('user-agent'), 160));
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
