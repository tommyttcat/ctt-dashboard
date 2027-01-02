// app/api/admin/gnews/route.ts — Google News headlines for Baxtor (lib/news/google). Admin only, same site only. POST { q?, topic?, days? }, so what was
// searched for is never in an address or a log. Cost: one free feed (115-195 KB) each time the owner asks; no timer, no KV, flat in subscribers.
import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { TOPICS, headlines, newsUrl } from '@/lib/news/google';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export async function POST(req: NextRequest) {
  const bad = await brokerGuard(req, true);
  if (bad) return bad;
  const b = (await req.json().catch(() => ({}))) as { q?: unknown; topic?: unknown; days?: unknown };
  const q = typeof b.q === 'string' ? b.q.trim().slice(0, 120) : '', topic = TOPICS.find(t => t === b.topic) ?? 'top', days = Math.max(1, Math.min(30, Math.round(Number(b.days)) || 2));
  try {
    const r = await fetch(newsUrl(q || null, topic, days), { cache: 'no-store', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) }), xml = r.ok ? await r.text() : '';
    if (!xml.includes('<rss')) throw new Error(String(r.status));
    return NextResponse.json({ items: headlines(xml, Date.now()) }, { headers: NO_STORE });
  } catch (e) { console.warn('[admin/gnews]', String((e as Error)?.message).slice(0, 60)); return NextResponse.json({ error: 'Google News did not answer' }, { status: 502, headers: NO_STORE }); }
}
