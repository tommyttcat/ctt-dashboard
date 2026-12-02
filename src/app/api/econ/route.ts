// ---------------------------------------------------------------------------
// US economic calendar — FMP-backed (2 Dec 2026)
//
// Rows: event / date / country / currency / actual / previous / estimate / impact, a bare array sorted by time.
// `date` is NEW YORK time ("YYYY-MM-DD HH:MM:SS"), which is what every reader parses it as. FMP sends UTC, so it is
// converted here.
//
// Was Benzinga from 16 Jun 2026. On 2 Dec 2026 it returned nothing for any date (its key is rejected elsewhere as
// "Invalid credentials"), which had silently emptied the calendar on the dashboard, the emails and the brief.
//
// Cost: one FMP call and one KV write per date range per 5 minutes, one KV read per edge miss (2 minutes). Flat in users.
// ---------------------------------------------------------------------------

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { CACHE, cacheHeaders, noCacheHeaders } from '@/lib/httpCache';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const CACHE_TTL_MS = 5 * 60 * 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const ET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** "2026-12-02 13:15:00" (UTC) → "2026-12-02 08:15:00" (New York). */
const toEt = (utc: string): string | null => {
  const t = Date.parse(`${utc.trim().replace(' ', 'T')}Z`);
  if (!Number.isFinite(t)) return null;
  const p = Object.fromEntries(ET.formatToParts(t).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};
const num = (v: unknown): number | null => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type FmpRow = { date?: string; country?: string; event?: string; actual?: unknown; previous?: unknown; estimate?: unknown; impact?: string; unit?: string | null };
/** Futures-positioning reports (CFTC) are reference data, not session events. */
const impactOf = (e: FmpRow): 'High' | 'Medium' | 'Low' => (/^CFTC\b/i.test(e.event ?? '') ? 'Low' : e.impact === 'High' || e.impact === 'Medium' ? e.impact : 'Low');

export async function GET(request: Request) {
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) return NextResponse.json({ error: 'Missing FMP key' }, { status: 500, headers: noCacheHeaders() });

  const { searchParams } = new URL(request.url);
  const todayEt = ET.format(new Date()).slice(0, 10);
  const pick = (k: string, d: string) => { const v = searchParams.get(k); return v && DAY.test(v) ? v : d; };
  const from = pick('from', shift(todayEt, -4)), to = pick('to', shift(todayEt, 10));
  const cacheKey = `econ_fmp_v1_${from}_${to}`;

  try {
    const cached = await kv.get<{ _t: number; events: unknown[] }>(cacheKey);
    if (cached?._t && Date.now() - cached._t < CACHE_TTL_MS) return NextResponse.json(cached.events, { headers: cacheHeaders(CACHE.NARRATIVE) });
  } catch { /* fall through to FMP */ }

  // One extra day each side: an evening release in New York is the next day in UTC.
  let raw: FmpRow[] | null = null;
  try {
    const r = await fetch(`https://financialmodelingprep.com/stable/economic-calendar?from=${from}&to=${shift(to, 1)}&country=US&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
    const j = r.ok ? await r.json() : null;
    if (Array.isArray(j)) raw = j as FmpRow[];
  } catch { /* handled below */ }
  if (!raw) return NextResponse.json({ error: 'Economic calendar feed failed' }, { status: 502, headers: noCacheHeaders() });

  const seen = new Set<string>();
  const events = raw.flatMap(e => {
    if (String(e.country ?? '').toUpperCase() !== 'US' || !e.event || !e.date) return [];
    const date = toEt(e.date);
    if (!date || date.slice(0, 10) < from || date.slice(0, 10) > to) return [];
    const id = `${date}|${e.event}`;
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ event: e.event, date, country: 'US', currency: 'USD', actual: num(e.actual), previous: num(e.previous), estimate: num(e.estimate), impact: impactOf(e), unit: e.unit ?? null }];
  }).sort((a, b) => a.date.localeCompare(b.date));

  if (events.length) { try { await kv.set(cacheKey, { _t: Date.now(), events }, { ex: 3600 }); } catch { /* non-fatal */ } }
  return NextResponse.json(events, { headers: cacheHeaders(CACHE.NARRATIVE) });
}
