/* lib/platScore.ts — the reading and writing behind a scored log of plans (lib/platLog has the rules): Plan a Trade's own, and Baxtor's calls.
 * Cost a look: 1 KV read, 1 write only when something was scored; FMP once per finished plan (11 KB of 5-minute bars, 2.5 KB daily, 0.8 KB splits). */
import { kv } from '@vercel/kv';
import { etMinuteNow } from '@/lib/scans/checklist';
import { etDateString, rthClose } from '@/lib/marketCalendar';
import { callList } from '@/lib/voice/calls';
import { dedupe, due, settle, tally, type PlatRec } from '@/lib/platLog';

const MAX = 15;   // scored per look, so a backlog never runs out of time
/** Scores whatever has finished since the last look and returns the counts. Throws when the log cannot be read. */
export async function scoreLog(log: string) {
  const all = (await kv.hgetall<Record<string, PlatRec>>(log)) ?? {};
  const today = etDateString(), min = etMinuteNow(), over = (d: string) => d < today || (d === today && min >= rthClose(d) + 15);
  const todo = Object.entries(all).filter(([, r]) => due(r.day, over) || due(r.swing, over));
  const key = (process.env.FMP_API_KEY || '').trim();
  const get = async (path: string): Promise<Record<string, unknown>[] | null> => {
    try { const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) }); const j = r.ok ? await r.json() : null; return Array.isArray(j) ? j : null; } catch { return null; }
  };
  const saved: Record<string, PlatRec> = {};
  await Promise.all(todo.slice(0, MAX).map(async ([k, r]) => { const n = await settle(r, get, over); if (n) all[k] = saved[k] = n; }));
  if (Object.keys(saved).length && process.env.VERCEL_ENV === 'production') await kv.hset(log, saved).catch(() => {});
  const recs = dedupe(all).sort((a, b) => b.at - a.at);
  return { day: tally(recs, 'day'), swing: tally(recs, 'swing'), recent: recs.slice(0, 12), calls: callList(recs), left: Math.max(0, todo.length - MAX) };
}
