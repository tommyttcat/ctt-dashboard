// app/api/admin/chart/alerts/route.ts — price alerts set from the CTT chart. Admin cookie only.
//
// GET → { alerts, fired }
// POST { s, price, now } → adds one (direction from where price is now: above or below)
// DELETE ?id=… → removes one
// PATCH { id, price, now } → moves one (a dragged alert line); PATCH { id, fire: true, at } → a screen saw it hit: off the
//   list, onto the fired list, so the 5-minute email check never sends it too. { won: false } when it was already gone.
//
// Stored in one KV key (chart_alerts_v1). Checked every 5 minutes in market hours by
// /api/admin/chart/alerts/check (Vercel cron); the email goes to the admin who set the alert.
// Cost: 1 read per GET; 1 read + 1 write per add/remove/move/fire. Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { ALERTS_KEY, MAX_ALERTS, alertDir, fireAlertIn, moveAlertIn, type AlertStore } from '@/lib/chart/drawings';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };

async function adminEmail(): Promise<string | null> {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return session?.isAdmin ? session.email : null;
}
const load = async (): Promise<AlertStore> => (await kv.get<AlertStore>(ALERTS_KEY)) ?? { alerts: [], fired: [] };

export async function GET() {
  if (!(await adminEmail())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return NextResponse.json(await load(), { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const email = await adminEmail();
  if (!email) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null) as { s?: string; price?: number; now?: number } | null;
  const s = String(body?.s ?? '').trim().toUpperCase();
  const price = Number(body?.price), now = Number(body?.now);
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  if (!(price > 0) || !(now > 0)) return NextResponse.json({ error: 'price looks wrong' }, { status: 400 });
  const store = await load();
  if (store.alerts.length >= MAX_ALERTS) return NextResponse.json({ error: `at most ${MAX_ALERTS} alerts` }, { status: 400 });
  store.alerts.push({
    id: Math.random().toString(36).slice(2, 12), s, price: Math.round(price * 10000) / 10000,
    dir: alertDir(price, now), email, createdAt: new Date().toISOString(),
  });
  await kv.set(ALERTS_KEY, store);
  return NextResponse.json(store, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  if (!(await adminEmail())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = req.nextUrl.searchParams.get('id') || '';
  const store = await load();
  const next = { alerts: store.alerts.filter(a => a.id !== id), fired: id === 'fired' ? [] : store.fired };
  await kv.set(ALERTS_KEY, next);
  return NextResponse.json(next, { headers: NO_STORE });
}

export async function PATCH(req: NextRequest) {
  if (!(await adminEmail())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null) as { id?: string; price?: number; now?: number; fire?: boolean; at?: number } | null;
  const id = String(body?.id ?? '');
  if (!id) return NextResponse.json({ error: 'no alert id' }, { status: 400 });
  const store = await load();
  if (body?.fire) {
    const at = Number(body.at);
    const r = fireAlertIn(store, id, at > 0 ? at : 0, new Date().toISOString());
    if (r.won) await kv.set(ALERTS_KEY, r.store);
    return NextResponse.json({ ...r.store, won: r.won }, { headers: NO_STORE });
  }
  const price = Number(body?.price), now = Number(body?.now);
  if (!(price > 0) || !(now > 0)) return NextResponse.json({ error: 'price looks wrong' }, { status: 400 });
  const next = moveAlertIn(store, id, price, now);
  if (!next) return NextResponse.json({ ...store, error: 'that alert has already fired or been deleted' }, { status: 404, headers: NO_STORE });
  await kv.set(ALERTS_KEY, next);
  return NextResponse.json(next, { headers: NO_STORE });
}
