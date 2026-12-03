/* lib/chart/steadyAxis.ts — the price scale's width only grows (until a new ticker or timeframe). Digits are not all the same width, so
 * a ticking price or the candle countdown made the library re-measure it several times a second: 64 px, 66, 64 … and the whole chart
 * shook sideways (owner, 3 Dec 2026: "the right chart is jittery"; measured 21 flips in 3.5 s). */
import type { IChartApi } from 'lightweight-charts';

const MAX = 110;
/** Call once per chart; returns { reset, stop }. */
export function steadyAxis(chart: IChartApi): { reset: () => void; stop: () => void } {
  let min = 0;
  const grow = () => {
    const ps = chart.priceScale('right'), w = Math.min(MAX, ps.width());
    if (w > min) { min = w; ps.applyOptions({ minimumWidth: w }); }
  };
  chart.timeScale().subscribeSizeChange(grow);
  grow();
  return { reset: () => { min = 0; chart.priceScale('right').applyOptions({ minimumWidth: 0 }); requestAnimationFrame(() => { try { grow(); } catch { /* chart gone */ } }); }, stop: () => chart.timeScale().unsubscribeSizeChange(grow) };
}
