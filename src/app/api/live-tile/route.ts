// app/api/live-tile/route.ts — the TapeDeck iPhone app's side of the CarPlay tile (owner, 30 Dec 2026). Admin cookie only.
//   GET  ?s=SOXL,SOXS → { favorites, state }   Favorites to choose from, and prices for the chosen ones (none chosen: the first four)
//   POST { token, syms, sandbox }              a tile is on: api/live-tile/push updates it every minute
//   DELETE                                     the tile is off
// Cost: GET 1 KV read + 1-2 small FMP calls when the app opens or starts a tile; POST / DELETE 1 KV write. One owner, one tile.
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { TILE_KEY, TILE_LIFE_MS, cleanSyms, cleanTile, tileQuotes } from '@/lib/tile/tile';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };
const say = (body: object, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
const admin = async () => !!(await verifySession((await cookies()).get(SESSION_COOKIE)?.value))?.isAdmin;

export async function GET(req: NextRequest) {
  if (!(await admin())) return say({ error: 'unauthorized' }, 401);
  const v = await kv.get<{ tickers?: unknown; order?: unknown }>('chart_favorites_v1');
  const list = Array.isArray(v?.tickers) ? (v!.tickers as string[]) : [], order = Array.isArray(v?.order) ? (v!.order as string[]) : [];
  const rank = (t: string) => { const i = order.indexOf(t); return i < 0 ? order.length : i; };
  const favorites = [...list].sort((a, b) => rank(a) - rank(b)).filter(t => cleanSyms([t]).length);
  const asked = cleanSyms(req.nextUrl.searchParams.get('s')), syms = asked.length ? asked : favorites.slice(0, 4), now = Date.now();
  return say({ favorites, state: { rows: await tileQuotes(syms, now), at: Math.floor(now / 1000) } });
}
export async function POST(req: NextRequest) {
  if (!(await admin())) return say({ error: 'unauthorized' }, 401);
  const tile = cleanTile(await req.json().catch(() => null), Date.now());
  if (!tile) return say({ error: 'tile looks wrong' }, 400);
  await kv.set(TILE_KEY, tile, { px: TILE_LIFE_MS });
  return say({ ok: true });
}
export async function DELETE() {
  if (!(await admin())) return say({ error: 'unauthorized' }, 401);
  await kv.del(TILE_KEY);
  return say({ ok: true });
}
