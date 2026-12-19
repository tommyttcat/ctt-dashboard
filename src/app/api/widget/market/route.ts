// app/api/widget/market/route.ts — the open TapeDeck saves its Market card here for the owner's iPhone widget
// (owner, 19 Dec 2026: "add it at the bottom of the other" — the card's tiles are worked out only in the page, so the page
// hands over its copy). /api/widget/glance reads it back in the same KV call as the Ripster summary.
//
// COST (19 Dec 2026): POST only, admin / CRON_SECRET gated, so only an open TapeDeck signed in as the owner writes. The
// card throttles itself to one save per 5 minutes and only when the card changed: at most 12 KV SETs an hour per open
// TapeDeck, ~1.5 KB each; flat in widget readers (they never write). No GET here.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { authorizedOrAdmin } from '@/lib/apiAuth';

import { WIDGET_MARKET_KEY } from '@/lib/widgetMarket';

export const dynamic = 'force-dynamic';
const MAX_BYTES = 8_000;

export async function POST(req: Request) {
  if (!(await authorizedOrAdmin(req))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const text = await req.text();
  if (text.length > MAX_BYTES) return NextResponse.json({ error: 'too large' }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }); }
  if (!body || typeof body !== 'object' || !Array.isArray((body as { tiles?: unknown }).tiles)) return NextResponse.json({ error: 'no tiles' }, { status: 400 });
  await kv.set(WIDGET_MARKET_KEY, { ...(body as object), at: Date.now() });
  return NextResponse.json({ ok: true });
}
