/* lib/chart/deskFeed.ts — the Trading Desk's list, kept current while TapeDeck is open (owner, 26 Dec 2026: "it should be
 * running all day … so when I go to the tab it has data"). One shared copy: the page runs it (useDeskFeed), the Desk shows it.
 *
 * Cost, measured: 1 KV read of about half a MB per refresh; every 5 minutes 4:00-20:00 ET on trading days (~190 a day),
 * hourly otherwise, paused while the browser tab is hidden (lib/poll). Admin-only, so flat in subscribers.
 */

import { useEffect, useSyncExternalStore } from 'react';
import type { Desk } from '../desk';
import { poll, pollMs } from '../poll';

export type DeskData = Desk & { earningsChecked?: boolean };
export interface DeskFeed { data: DeskData | null; failed: boolean }
const EMPTY: DeskFeed = { data: null, failed: false }, subs = new Set<() => void>();
let now: DeskFeed = EMPTY, busy = false, users = 0, stop: (() => void) | null = null, wait: ReturnType<typeof setTimeout> | null = null;
const set = (f: DeskFeed) => { now = f; subs.forEach(s => s()); };

/** Read the list now. One request at a time; a failed one keeps the last good list. */
export async function loadDesk(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const r = await fetch('/api/admin/chart/desk', { signal: AbortSignal.timeout(25_000) });
    if (!r.ok) throw new Error(String(r.status));
    set({ data: (await r.json()) as DeskData, failed: false });
  } catch { set({ data: now.data, failed: true }); }
  busy = false;
}

function start() {
  if (users++) return;
  wait = setTimeout(() => { wait = null; if (!now.data) void loadDesk(); }, 3000);   // after the chart's own first requests
  stop = poll(() => void loadDesk(), pollMs.marketHours(5 * 60_000, 60 * 60_000));
}
function end() {
  if (--users) return;
  if (wait) clearTimeout(wait);
  stop?.(); wait = null; stop = null;
}

/** Keep the list current for as long as the caller is on screen. */
export function useDeskFeed(on: boolean) {
  useEffect(() => { if (!on) return; start(); return end; }, [on]);
}
export const useDesk = (): DeskFeed => useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb); }; }, () => now, () => EMPTY);
