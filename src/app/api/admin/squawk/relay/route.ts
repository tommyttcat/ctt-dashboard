// app/api/admin/squawk/relay/route.ts — introduces the iPad to the Mac so squawk can play on the iPad (owner, 3 Dec 2026). Admin
// only. Passes two connection notes (SDP), nothing else: the sound goes straight from the Mac to the iPad over their own network.
//
//   POST { role: 'pad', sdp }        the iPad asks → { id }            (1 KV write, gone in 60 s)
//   GET  ?role=mac                   the Mac looks for a request       (1 KV read, every 15 s while squawk plays there)
//   POST { role: 'mac', id, sdp }    the Mac answers                   (1 KV write, gone in 60 s)
//   GET  ?role=pad&id=…              the iPad waits for the answer     (1 KV read, every 1.5 s for at most 40 s)
//
// kind: 'mic' (owner, 2 Jan 2027) is the same introduction the other way: the iPad's microphone for the Mac's Baxtor (components/chart/padMic), under its
// own keys so the two never mix.
//
// Owner only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { kv } from '@vercel/kv';
import { brokerGuard, NO_STORE } from '@/lib/broker/guard';

export const dynamic = 'force-dynamic';

const ASK = (mic: boolean) => (mic ? 'voice_mic_ask_v1' : 'squawk_relay_ask_v1');
const ANS = (mic: boolean, id: string) => `${mic ? 'voice_mic_ans_v1' : 'squawk_relay_ans_v1'}:${id}`;
const ID = /^[a-z0-9]{8,24}$/;
const sdpOk = (v: unknown): v is string => typeof v === 'string' && v.startsWith('v=0') && v.length <= 20_000;
const out = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  const q = req.nextUrl.searchParams, mic = q.get('kind') === 'mic';
  if (q.get('role') === 'mac') return out({ ask: (await kv.get<{ id: string; sdp: string }>(ASK(mic))) ?? null });
  const id = q.get('id') ?? '';
  if (q.get('role') !== 'pad' || !ID.test(id)) return out({ error: 'which?' }, 400);
  return out({ sdp: (await kv.get<string>(ANS(mic, id))) ?? null });
}

export async function POST(req: NextRequest) {
  const bad = await brokerGuard(req, true);
  if (bad) return bad;
  const b = await req.json().catch(() => null) as { role?: unknown; kind?: unknown; id?: unknown; sdp?: unknown } | null;
  if (!b || !sdpOk(b.sdp)) return out({ error: 'that does not look right' }, 400);
  const mic = b.kind === 'mic';
  if (b.role === 'pad') {
    const id = Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4);
    await kv.set(ASK(mic), { id, sdp: b.sdp }, { ex: 60 });
    return out({ id });
  }
  if (b.role === 'mac' && typeof b.id === 'string' && ID.test(b.id)) { await kv.set(ANS(mic, b.id), b.sdp, { ex: 60 }); return out({ ok: true }); }
  return out({ error: 'which?' }, 400);
}
