// app/api/live-tile/push/route.ts — once a minute, 7:00 ET to the close: fresh prices to the CarPlay / Lock Screen tile.
//
// NOT SCHEDULED YET (30 Dec 2026): needs the owner's Apple push key in Vercel first (lib/tile/apns). Then add to vercel.json:
//   { "path": "/api/live-tile/push", "schedule": "* 11-21 * * 1-5" }     (UTC, covers both sides of DST; the ET clock below decides)
// Cost: 660 runs a weekday, each 1 KV read; with a tile on, plus one FMP call (two before the open) for at most 4 tickers and one push
// to Apple. One owner, one tile: flat in users.
import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { authorized } from '@/lib/apiAuth';
import { apnsKey, pushTile } from '@/lib/tile/apns';
import { TILE_KEY, tilePayload, tilePhase, tileQuotes, type Tile } from '@/lib/tile/tile';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const now = Date.now(), phase = tilePhase(now), key = apnsKey();
  if (!phase || !key) return NextResponse.json({ skipped: key ? 'market closed' : 'no Apple key' });
  const tile = await kv.get<Tile>(TILE_KEY);
  if (!tile) return NextResponse.json({ skipped: 'no tile on' });
  const rows = await tileQuotes(tile.syms, now), end = phase === 'after';
  if (!rows.length && !end) return NextResponse.json({ skipped: 'no prices' });
  const r = await pushTile(key, tile.token, tile.sandbox, tilePayload({ rows, at: Math.floor(now / 1000) }, end));
  // Swiped away, expired, or finished for the day: forget it. Only if it is still the same tile: the phone may have just started another.
  const gone = r.status === 410 || (r.status === 400 && r.reason === 'BadDeviceToken') || (end && r.status === 200);
  if (gone && (await kv.get<Tile>(TILE_KEY))?.token === tile.token) await kv.del(TILE_KEY);
  if (r.status !== 200 && r.status !== 410) console.error('[live-tile/push]', r.status, r.reason);
  return NextResponse.json({ sent: r.status === 200, status: r.status, reason: r.reason, rows: rows.length, end });
}
