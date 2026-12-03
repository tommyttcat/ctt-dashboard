/* lib/chart/crashReport.ts — tells the server log when TapeDeck crashed (api/admin/client-error). Two kinds: "error" (the page threw;
 * app/tapedeck/error.tsx) and "killed" (the browser ended the page without a goodbye, as an iPad does when a page uses too much
 * memory: the next load finds this tab's mark still there). One call per crash, no KV. */
const KEY = 'td_alive';

export function reportCrash(kind: 'error' | 'killed', message: string, stack = ''): void {
  try {
    void fetch('/api/admin/client-error', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, message, stack, size: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}` }) }).catch(() => {});
  } catch { /* nothing more to do */ }
}

/** While TapeDeck is open: marks this tab alive every 5 s; a load that finds a mark under 30 s old reports it. Returns the stop. */
export function watchForKill(): () => void {
  if (typeof window === 'undefined') return () => {};
  const mark = () => { try { if (!document.hidden) sessionStorage.setItem(KEY, String(Date.now())); else sessionStorage.removeItem(KEY); } catch { /* storage off */ } };
  const bye = () => { try { sessionStorage.removeItem(KEY); } catch { /* storage off */ } };
  try {
    const was = Number(sessionStorage.getItem(KEY) ?? 0);
    if (was && Date.now() - was < 30_000) reportCrash('killed', `the page ended ${Math.round((Date.now() - was) / 1000)} s before this load without closing`);
  } catch { /* storage off */ }
  mark();
  const id = setInterval(mark, 5000);   // inside the browser only
  window.addEventListener('pagehide', bye);
  document.addEventListener('visibilitychange', mark);
  return () => { clearInterval(id); bye(); window.removeEventListener('pagehide', bye); document.removeEventListener('visibilitychange', mark); };
}
