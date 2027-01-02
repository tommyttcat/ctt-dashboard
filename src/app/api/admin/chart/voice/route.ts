// app/api/admin/chart/voice/route.ts — a one-time pass for TapeDeck's voice assistant (owner, 2 Jan 2027). Admin only, same site only.
// POST { voice, accent, skills?, read? } → { token, setup, expires, build }. GET → { build }, so a page left open knows when it is old. The Google key (GEMINI_API_KEY, the owner's free-tier key) stays on the server; the page gets a pass that
// starts one session with the setup in lib/voice/setup locked in. Audio goes from the browser straight to Google, never through here.
// Cost: one small call when a conversation starts (then at most one every 2 hours), one when he reads a headline or alert aloud after 100 quiet seconds, and one GET every 15 minutes from an open Baxtor page. No KV. Owner only, flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { buildId } from '@/lib/chart/build';
import { readSetup, voiceSetup } from '@/lib/voice/setup';
import { pickOf } from '@/lib/voice/voices';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;
const LIFE_MS = 2 * 3600_000;

export async function GET(req: NextRequest) { return (await brokerGuard(req, false)) ?? NextResponse.json({ build: buildId() }, { headers: NO_STORE }); }

export async function POST(req: NextRequest) {
  const bad = await brokerGuard(req, true);
  if (bad) return bad;
  const no = (error: string, status: number) => NextResponse.json({ error }, { status, headers: NO_STORE });
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return no('no-key', 503);
  const b = (await req.json().catch(() => null)) as { skills?: unknown; read?: unknown; web?: unknown } | null, known = Array.isArray(b?.skills) ? b.skills.slice(0, 200).map(String) : undefined;
  const setup = b?.read === true ? readSetup(pickOf(b)) : voiceSetup(pickOf(b), known, b?.web !== false), expires = Date.now() + LIFE_MS;
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(10_000), headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ uses: 1, expireTime: new Date(expires).toISOString(), newSessionExpireTime: new Date(Date.now() + 2 * 60_000).toISOString(), bidiGenerateContentSetup: setup }),
    });
    const j = (await r.json().catch(() => null)) as { name?: string; error?: { message?: string } } | null;
    if (!r.ok || !j?.name) {
      console.warn('[chart/voice]', r.status, String(j?.error?.message ?? '').slice(0, 300));
      return no(r.status === 429 ? 'limit' : r.status === 400 || r.status === 401 || r.status === 403 ? 'refused' : 'google', 502);
    }
    return NextResponse.json({ token: j.name, setup, expires, build: buildId() }, { headers: NO_STORE });
  } catch { return no('google', 502); }
}
