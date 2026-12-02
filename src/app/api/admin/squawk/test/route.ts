// app/api/admin/squawk/test/route.ts — does CTT's Benzinga key cover their audio squawk? (owner, 2 Dec 2026)
// Opens Benzinga's documented squawk socket, signs in with the key, joins the room and lists the channels, then hangs
// up. Never starts a stream and never returns the key. Admin only; run by hand. One Benzinga connection, no KV.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

type Msg = { id?: string; type?: string; error?: unknown; streams?: { id: number; description?: string; allowedListening?: boolean }[]; existingPresenters?: unknown[] };

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  const s = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers });
  const key = (process.env.BENZINGA_API_KEY || '').trim();
  if (!key) return NextResponse.json({ works: false, step: 'key', says: 'BENZINGA_API_KEY is not set' }, { headers });

  const result = await new Promise<Record<string, unknown>>(resolve => {
    let step = 'connect';
    const ws = new WebSocket('wss://squawk.benzinga.com/ws/v4/squawk');
    const done = (r: Record<string, unknown>) => { clearTimeout(timer); try { ws.close(); } catch { /* already closed */ } resolve(r); };
    const timer = setTimeout(() => done({ works: false, step, says: 'no answer in 12 seconds' }), 12_000);
    const send = (m: Record<string, unknown>) => { step = String(m.type); ws.send(JSON.stringify({ ...m, id: crypto.randomUUID() })); };
    ws.onopen = () => send({ type: 'auth', role: 'viewer', apikey: key });
    ws.onerror = () => done({ works: false, step, says: 'connection failed' });
    ws.onclose = e => done({ works: false, step, says: `Benzinga closed the connection (${e.code}${e.reason ? ` ${e.reason}` : ''})`.replaceAll(key, '***') });
    ws.onmessage = e => {
      let m: Msg;
      try { m = JSON.parse(String(e.data)) as Msg; } catch { return; }
      if (m.error) return done({ works: false, step, says: JSON.stringify(m.error).replaceAll(key, '***').slice(0, 300) });
      if (m.type === 'authResponse') send({ type: 'joinRoom', room: 'PRO' });
      else if (m.type === 'joinRoomResponse') send({ type: 'getAvailableStreams' });
      else if (m.type === 'getAvailableStreamsResponse') {
        const channels = (m.streams ?? []).map(x => ({ id: x.id, name: x.description, canListen: !!x.allowedListening }));
        done({ works: channels.some(c => c.canListen), step: 'done', channels });
      }
    };
  });
  return NextResponse.json(result, { headers });
}
