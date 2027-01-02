// app/api/admin/google/route.ts — Baxtor and the owner's Gmail and Calendar (2 Jan 2027). Admin only, same site only. A POST, so what was searched for is
// never in an address or a log. Reads, and moves mail to the Trash and back (lib/google/owner). Cost: Google calls are free; one KV read per cold instance; only when the owner asks.
// POST { what: 'status' | 'disconnect' | 'mail', q | 'message', id | 'calendar', days | 'files', q | 'file', id | 'pdf', id, part | 'peek' | 'trash' | 'untrash', ids }
import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { MAX_MAIL, bin, calendar, configured, disconnect, file, files, mail, message, pdf, peek, status } from '@/lib/google/owner';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;
const ID = /^[a-zA-Z0-9]{8,40}$/;

export async function POST(req: NextRequest) {
  const bad = await brokerGuard(req, true);
  if (bad) return bad;
  const out = (b: unknown, s = 200) => NextResponse.json(b, { status: s, headers: NO_STORE });
  const b = (await req.json().catch(() => ({}))) as { what?: unknown; q?: unknown; id?: unknown; ids?: unknown; days?: unknown; part?: unknown };
  try {
    if (b.what === 'status') return out(await status());
    if (!configured()) return out({ error: 'no-client' }, 503);
    if (b.what === 'disconnect') { await disconnect(); return out({ ok: true }); }
    if (b.what === 'mail') return out(await mail(String(b.q ?? '').slice(0, 200)));
    if (b.what === 'message' && typeof b.id === 'string' && ID.test(b.id)) return out(await message(b.id));
    if (b.what === 'files') return out(await files(String(b.q ?? '').trim().slice(0, 120)));
    if (b.what === 'file' && typeof b.id === 'string' && /^[\w-]{10,120}$/.test(b.id)) return out(await file(b.id));
    if (b.what === 'pdf' && typeof b.id === 'string' && /^[\w-]{10,120}$/.test(b.id) && [0, 1, 2, 3, 4].includes(Number(b.part))) return out(await pdf(b.id, Number(b.part)));
    if (b.what === 'calendar') return out(await calendar(Math.max(1, Math.min(14, Math.round(Number(b.days)) || 1))));
    if (b.what === 'peek' || b.what === 'trash' || b.what === 'untrash') {
      const ids = Array.isArray(b.ids) ? [...new Set(b.ids)] : [];
      if (!ids.length || ids.length > MAX_MAIL || !ids.every((i): i is string => typeof i === 'string' && ID.test(i))) return out({ error: 'which?' }, 400);
      return out(b.what === 'peek' ? await peek(ids) : await bin(ids, b.what === 'untrash'));
    }
    return out({ error: 'which?' }, 400);
  } catch (e) {
    const m = String((e as Error)?.message ?? '');
    console.warn('[admin/google]', m.slice(0, 80));
    return out({ error: m === 'not-connected' || m === 'reconnect' || m === 'more' || m === 'drive-off' ? m : 'google' }, 502);
  }
}
