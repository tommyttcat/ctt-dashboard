// app/api/admin/google/route.ts — Baxtor reads the owner's Gmail and Calendar (2 Jan 2027). Admin only, same site only. A POST, so what was searched for is
// never in an address or a log. Read only (lib/google/owner). Cost: Google calls are free; one KV read per cold instance; only when the owner asks.
// POST { what: 'status' | 'disconnect' | 'mail', q | 'message', id | 'calendar', days }
import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { calendar, configured, disconnect, mail, message, status } from '@/lib/google/owner';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

export async function POST(req: NextRequest) {
  const bad = await brokerGuard(req, true);
  if (bad) return bad;
  const out = (b: unknown, s = 200) => NextResponse.json(b, { status: s, headers: NO_STORE });
  const b = (await req.json().catch(() => ({}))) as { what?: unknown; q?: unknown; id?: unknown; days?: unknown };
  try {
    if (b.what === 'status') return out(await status());
    if (!configured()) return out({ error: 'no-client' }, 503);
    if (b.what === 'disconnect') { await disconnect(); return out({ ok: true }); }
    if (b.what === 'mail') return out(await mail(String(b.q ?? '').slice(0, 200)));
    if (b.what === 'message' && typeof b.id === 'string' && /^[a-zA-Z0-9]{8,40}$/.test(b.id)) return out(await message(b.id));
    if (b.what === 'calendar') return out(await calendar(Math.max(1, Math.min(14, Math.round(Number(b.days)) || 1))));
    return out({ error: 'which?' }, 400);
  } catch (e) {
    const m = String((e as Error)?.message ?? '');
    console.warn('[admin/google]', m.slice(0, 80));
    return out({ error: m === 'not-connected' || m === 'reconnect' ? m : 'google' }, 502);
  }
}
