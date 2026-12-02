/* lib/chart/smartPrefs.ts — the smart stop's settings, shared by the Trade panel and the chart panes: shown or not, the dollars
   at risk (both kept in this browser), and which side the ticket is on when nothing is held. */

import type { StopSide } from './smartStop';

export type SmartPrefs = { on: boolean; risk: number; side: StopSide };
const DEF: SmartPrefs = { on: true, risk: 100, side: 'long' };
let state: SmartPrefs = DEF, loaded = false;
const subs = new Set<() => void>();

export function getSmartPrefs(): SmartPrefs {
  if (!loaded && typeof window !== 'undefined') {
    loaded = true;
    try {
      const risk = Number(localStorage.getItem('ctt_smart_risk') ?? DEF.risk);
      state = { ...DEF, on: localStorage.getItem('ctt_smart_on') !== '0', risk: Number.isFinite(risk) && risk >= 0 ? risk : DEF.risk };
    } catch { /* storage off */ }
  }
  return state;
}
export const serverSmartPrefs = () => DEF;
export function subscribeSmartPrefs(f: () => void): () => void { subs.add(f); return () => { subs.delete(f); }; }
export function setSmartPrefs(p: Partial<SmartPrefs>): void {
  const cur = getSmartPrefs(), next = { ...cur, ...p };
  if (next.on === cur.on && next.risk === cur.risk && next.side === cur.side) return;
  state = next;
  try { localStorage.setItem('ctt_smart_on', next.on ? '1' : '0'); localStorage.setItem('ctt_smart_risk', String(next.risk)); } catch { /* storage off */ }
  subs.forEach(f => f());
}
