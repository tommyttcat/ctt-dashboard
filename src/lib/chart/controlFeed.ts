/* lib/chart/controlFeed.ts — who's in control, per ticker, for the Control tab (owner, 23 Dec 2026; a tag on every chart used it for an hour and was removed). Each ticker is
 * asked once a minute while in sight, up to 4 of them (Webull: 60 a minute, 50 of those go to a Large Orders run). The reads of the last 30
 * minutes are kept in this browser, so a reload doesn't start the "last 10 minutes" over. */
import { poll, pollMs } from '@/lib/poll';
import { isMarketSessionWindow } from '@/lib/marketCalendar';
import { CONTROL, addRead, type FlowRead } from './control';

/** `today` = the newest read is from today's session; `stale` = no fresh read for 5 minutes in market hours. */
export interface ControlState { list: FlowRead[]; failed: boolean; today: boolean; stale: boolean }
type Sub = (s: ControlState) => void;
const KEY = 'ctt_control_v1', MAX = 4, STALE_MS = 5 * 60_000;
const subs = new Map<string, Map<Sub, boolean>>(), reads = new Map<string, FlowRead[]>(), asked = new Map<string, number>(), failed = new Set<string>();
let stop: (() => void) | null = null, loaded = false;

const etDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(Date.now()).replace(/-/g, '');
function restore() {
  if (loaded) return;
  loaded = true;
  try {
    for (const [s, l] of Object.entries(JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, FlowRead[]>)) {
      const ok = l.filter(r => Date.now() - r.at < CONTROL.keepMs);
      if (ok.length) reads.set(s, ok);
    }
  } catch { /* nothing saved */ }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...reads].sort((a, b) => b[1][b[1].length - 1].at - a[1][a[1].length - 1].at).slice(0, 8)))); } catch { /* storage off */ }
}
function state(s: string): ControlState {
  const list = reads.get(s) ?? [], d = list[list.length - 1];
  return { list, failed: failed.has(s), today: d?.date === etDay(), stale: !d || (isMarketSessionWindow() && Date.now() - d.at > STALE_MS) };
}
const tell = (s: string) => { const x = state(s); for (const f of subs.get(s)?.keys() ?? []) f(x); };

async function load(s: string) {
  if (!subs.has(s) || document.hidden || Date.now() - (asked.get(s) ?? 0) < 50_000) return;
  asked.set(s, Date.now());
  const j = await fetch(`/api/admin/chart/control?s=${encodeURIComponent(s)}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (j?.date) {
    const had = reads.get(s) ?? [];
    if (!(had.length && had[had.length - 1].at >= j.at)) { reads.set(s, addRead(had, { at: j.at, date: j.date, in: j.in, out: j.out, bigIn: j.bigIn, bigOut: j.bigOut })); save(); }
    failed.delete(s);
  } else failed.add(s);
  tell(s);
}
/** The tickers asked for: the one on the Control tab first, then the charts in the order they opened. */
const wanted = () => [...subs].sort((a, b) => Number([...b[1].values()].includes(true)) - Number([...a[1].values()].includes(true))).slice(0, MAX).map(x => x[0]);

export function subscribeControl(s: string, f: Sub, first = false): () => void {
  restore();
  if (!subs.has(s)) subs.set(s, new Map());
  subs.get(s)!.set(f, first);
  if (reads.has(s)) f(state(s));
  const wait = setTimeout(() => { if (wanted().includes(s)) void load(s); }, 500);   // flicking through tickers asks for nothing
  stop ??= poll(() => { for (const x of wanted()) void load(x); }, pollMs.marketHours(60_000, 900_000));
  return () => { clearTimeout(wait); subs.get(s)?.delete(f); if (!subs.get(s)?.size) subs.delete(s); if (!subs.size) { stop?.(); stop = null; } };
}
