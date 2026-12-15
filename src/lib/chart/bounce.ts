/**
 * Bounce areas (owner, 15 Dec 2026: "ok can we mark on the chart these bounce areas?"). UNTESTED: written from one day of
 * SOXL / SOXS 3-minute bars (15 Dec 2026), where every good reversal had the same three parts:
 *
 *   FLUSH    a bar that breaks the lowest low of the last `look` bars on `flushVol`× normal volume, closing under VWAP:
 *            the selling that runs the stops under an earlier low. A lower low on the next bars moves the flush down.
 *   BASE     no new low for a few bars (volume usually dries up; after a climax of 3× or more it can turn at once).
 *   TRIGGER  the first up bar (close over its open and over the last close) on `trigVol`× normal volume, within
 *            `window` bars of the latest low, without a new low. Marked B under the bar.
 *
 * The area is shaded from the flush low up to the base's lowest close, and runs right until a bar closes under the low
 * (the stop) or the session ends. "Normal" volume is the average of up to 20 earlier bars of the same session, leaving out
 * the first 15 minutes (the open's volume would make every later bar look quiet).
 *
 * Bars are intraday with `t` in ms; `clock` turns ms into the ET date and minutes after midnight. Regular hours only.
 */
export interface BounceBar { t: number; o: number; h: number; l: number; c: number; v: number }
export interface BounceArea {
  /** The flush bar (the low), the trigger bar, and the last bar the area holds to. */
  t1: number; tTrig: number; t2: number;
  lo: number; hi: number;
  flushX: number; trigX: number; underVwapPct: number;
  /** Closed under the low later in the session. */
  broken: boolean;
  tip: string;
}
export interface BounceOpts { look: number; flushVol: number; trigVol: number; window: number; minAvgBars: number }
export const BOUNCE_DEFAULTS: BounceOpts = { look: 10, flushVol: 1.3, trigVol: 1.3, window: 8, minAvgBars: 4 };

const RTH_START = 570, RTH_END = 960, SKIP_OPEN = 15;

export function bounceAreas(bars: BounceBar[], clock: (ms: number) => { date: string; mins: number }, opts: BounceOpts = BOUNCE_DEFAULTS): BounceArea[] {
  const days = new Map<string, { b: BounceBar; mins: number }[]>();
  for (const b of bars) {
    const k = clock(b.t);
    if (k.mins < RTH_START || k.mins >= RTH_END) continue;
    let d = days.get(k.date);
    if (!d) { d = []; days.set(k.date, d); }
    d.push({ b, mins: k.mins });
  }
  const out: BounceArea[] = [];
  for (const rows of days.values()) {
    const n = rows.length;
    const vwap: number[] = [], avg: (number | null)[] = [];
    let pv = 0, vv = 0;
    for (let i = 0; i < n; i++) {
      const { b } = rows[i];
      pv += ((b.h + b.l + b.c) / 3) * b.v; vv += b.v;
      vwap.push(vv > 0 ? pv / vv : b.c);
      const prior: number[] = [];
      for (let j = i - 1; j >= 0 && prior.length < 20; j--) if (rows[j].mins >= RTH_START + SKIP_OPEN) prior.push(rows[j].b.v);
      avg.push(prior.length >= opts.minAvgBars ? prior.reduce((a, x) => a + x, 0) / prior.length : null);
    }
    const x = (i: number) => (avg[i] ? rows[i].b.v / avg[i]! : 0);
    let i = opts.look;
    while (i < n) {
      const b = rows[i].b;
      let prevLow = Infinity;
      for (let j = i - opts.look; j < i; j++) prevLow = Math.min(prevLow, rows[j].b.l);
      if (!(b.l < prevLow && x(i) >= opts.flushVol && b.c < vwap[i])) { i++; continue; }
      // A flush. Follow it: a lower low moves it down; the first up bar on volume above the low is the trigger.
      let low = b.l, lowAt = i, flushX = x(i), trig = -1;
      for (let j = i + 1; j < n && j - lowAt <= opts.window; j++) {
        const r = rows[j].b;
        if (r.l < low) { low = r.l; lowAt = j; flushX = Math.max(flushX, x(j)); continue; }
        if (r.c > r.o && r.c > rows[j - 1].b.c && x(j) >= opts.trigVol) { trig = j; break; }
      }
      if (trig < 0) { i = lowAt + 1; continue; }
      let baseClose = Infinity;
      for (let j = lowAt; j < trig; j++) baseClose = Math.min(baseClose, rows[j].b.c);
      let end = n - 1, broken = false;
      for (let j = trig + 1; j < n; j++) if (rows[j].b.c < low) { end = j; broken = true; break; }
      const under = ((vwap[lowAt] - low) / vwap[lowAt]) * 100;
      const quick = trig === lowAt + 1;
      out.push({
        t1: rows[i].b.t, tTrig: rows[trig].b.t, t2: rows[end].b.t, lo: low, hi: Math.max(low, baseClose),
        flushX, trigX: x(trig), underVwapPct: under, broken,
        tip: `B — bounce: flushed to ${low.toFixed(2)} on ${flushX.toFixed(1)}× volume, ${under.toFixed(1)}% under VWAP, breaking the ${opts.look}-bar low`
          + `\n${quick ? 'Turned the very next bar' : `Held ${trig - lowAt - 1} bar${trig - lowAt - 1 === 1 ? '' : 's'} without a new low`}, then an up bar on ${x(trig).toFixed(1)}× volume`
          + `\nStop under ${low.toFixed(2)}${broken ? ' · closed under it later' : ''} · from one day of SOXL / SOXS · untested`,
      });
      i = trig + 1;
    }
  }
  return out;
}

/** Minute bars rolled into 3-minute bars (the rules were worked out on 3-minute bars; 5m / 15m charts show the same areas). */
export function toThreeMin<T extends BounceBar>(bars: T[]): BounceBar[] {
  const out: BounceBar[] = [];
  let cur: BounceBar | null = null, key = -1;
  for (const b of bars) {
    const k = Math.floor(b.t / 180_000);
    if (k !== key || !cur) { cur = { t: k * 180_000, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }; out.push(cur); key = k; }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; }
  }
  return out;
}
