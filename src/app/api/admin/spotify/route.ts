// app/api/admin/spotify/route.ts — plays on a named speaker once the owner has signed in to Spotify (lib/spotify/owner): POST { do: 'status' | 'disconnect' |
// 'speakers' | a move, on?, uri?, level? }. Without `do` it finds a song, album, artist or playlist by name for Baxtor (owner, 2 Jan 2027). Admin only, same site only. POST { q, kind }.
// Uses the owner's free Spotify app key (SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET) for public search only: no sign-in, nothing of their account, so their private
// playlists are not found. Spec: developer.spotify.com open-api-schema-personal.yaml (the free Personal tier; the owner needs Premium). The Mac app plays what is found. Cost: one or two small calls when the owner asks; no timer, no KV, flat in subscribers.
import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { DjError, disconnect, dj, speakers, status } from '@/lib/spotify/owner';
import { DJ, KINDS, isUri, keyFault, readMusic, refusal } from '@/lib/voice/music';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;
let held: { why: string; until: number } | null = null;   // Spotify asked to be left alone
let pass: { token: string; until: number } | null = null;

async function token(id: string, secret: string): Promise<string | null> {
  if (pass && pass.until > Date.now()) return pass.token;
  const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(6000), headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  const j = await r.json().catch(() => null);
  if (!r.ok || typeof j?.access_token !== 'string') { console.warn('[admin/spotify] key', r.status); return null; }
  pass = { token: j.access_token, until: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60_000 };
  return pass.token;
}
export async function POST(req: NextRequest) {
  const bad = await brokerGuard(req, true);
  if (bad) return bad;
  const no = (error: string, status: number) => NextResponse.json({ error }, { status, headers: NO_STORE });
  const b = (await req.json().catch(() => null)) as { q?: unknown; kind?: unknown; do?: unknown; on?: unknown; uri?: unknown; level?: unknown } | null, q = typeof b?.q === 'string' ? b.q.trim().slice(0, 150) : '', kind = KINDS.find(k => k === b?.kind) ?? 'track';
  const id = (process.env.SPOTIFY_CLIENT_ID || '').trim(), secret = (process.env.SPOTIFY_CLIENT_SECRET || '').trim();
  const out = (x: unknown) => NextResponse.json(x, { headers: NO_STORE });
  if (b?.do === 'status') return out(await status());
  if (!id || !secret) return no('no-key', 503);
  if (b?.do != null) {
    const move = DJ.find(m => m === b.do), on = typeof b.on === 'string' ? b.on.trim().slice(0, 80) : '', level = Number(b.level);
    try {
      if (b.do === 'disconnect') { await disconnect(); return out({ ok: true }); }
      if (b.do === 'speakers') return out({ speakers: (await speakers()).map(s => ({ name: s.name, kind: s.kind, playing: s.active })) });
      if (!move || (b.uri != null && !isUri(b.uri)) || (move === 'volume' && !(b.level != null && Number.isInteger(level) && level >= 0 && level <= 100))) return no('what?', 400);
      return out({ ok: true, ...(await dj({ move, ...(on ? { on } : {}), ...(isUri(b.uri) ? { uri: b.uri } : {}), ...(move === 'volume' ? { level } : {}) })) });
    } catch (e) {
      const why = e instanceof DjError ? e.message : 'slow';
      console.warn('[admin/spotify]', String(b.do), why);
      return NextResponse.json({ error: why, names: e instanceof DjError ? e.names : undefined }, { status: 502, headers: NO_STORE });
    }
  }
  if (!q) return no('empty', 400);
  if (held && held.until > Date.now()) return no(held.why, 502);
  try {
    const t = await token(id, secret); if (!t) return no(keyFault(id, secret), 502);
    const r = await fetch(`https://api.spotify.com/v1/search?${new URLSearchParams({ q, type: kind, limit: '5' })}`, { cache: 'no-store', signal: AbortSignal.timeout(6000), headers: { Authorization: `Bearer ${t}` } });
    if (r.status === 401) pass = null;
    if (!r.ok) { const x = refusal(r.status, await r.json().catch(() => null), r.headers.get('retry-after')); if (x.wait) held = { why: x.why, until: Date.now() + x.wait }; console.warn('[admin/spotify]', r.status, x.why); return no(x.why, 502); }
    return NextResponse.json({ found: readMusic(await r.json(), kind) }, { headers: NO_STORE });
  } catch (e) { console.warn('[admin/spotify]', String((e as Error)?.message).slice(0, 60)); return no('slow', 502); }
}
