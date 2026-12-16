/**
 * Bounce areas (owner, 15 Dec 2026: "ok can we mark on the chart these bounce areas?"). UNTESTED: written from one day of
 * SOXL / SOXS 3-minute bars (15 Dec 2026), where every good reversal had the same three parts:
 *
 *   FLUSH    a bar that breaks the lowest low of the last `look` bars on `flushVol`× normal volume, closing under VWAP:
 *            the selling that runs the stops under an earlier low. A lower low on the next bars moves the flush down.
 *   BASE     no new low for a few bars (volume usually dries up; after a climax of 3× or more it can turn at once).
 *   TRIGGER  the first up bar (close over its open and over the last close) on `trigVol`× normal volume, within
 *            `window` bars of the latest low, without a new low. Marked B under the bar. Or a HAMMER: the bar making the low
 *            closes in the top third of its range, over its open and the last close, on trigger volume (area: low to its open).
 *
 * The area is shaded from the flush low up to the base's lowest close, and runs right until a bar closes under the low
 * (the stop) or the session ends. "Normal" volume is the average of up to 20 earlier bars of the same session, leaving out
 * the first 15 minutes (the open's volume would make every later bar look quiet).
 *
 * B2 — a bounce off the bounce (owner, 15 Dec 2026: "so what about a bounce off of a bounce"): after the area, price leaves it
 * (a close `leavePct`% over its top), comes back to within `touchPct`% of the top or into it without closing under the low,
 * then the first up bar on `trig2Vol`× volume within `window` bars of the last touch. Touches count from `gap` bars after the
 * last B / B2 (the base right after a B is not a retest), and price must leave again before the next B2. On 15 Dec every retest held (4 of 4) but paid less than the first bounce (+0.9–2% against +2.8–5%), and came on
 * quieter volume (0.7–1.3×), hence the lower bar (0.9×).
 *
 * Bars are intraday with `t` in ms; `clock` turns ms into the ET date and minutes after midnight. Regular hours only.
 *
 * `swing` (daily / weekly charts, owner 15 Dec 2026: "daily and weekly too"): the same rules on the chart's own bars as one
 * run, with no sessions: VWAP becomes the volume-weighted price of the last 20 bars and "normal" volume the last 20 bars.
 * Never tested on daily or weekly bars.
 *
 * The open (owner, 16 Dec 2026: "isnt this a bounce?" — a flush and turn in the first 10 minutes): given `openVol`, the first
 * 30 minutes can mark too. Before 10:00 ET a flush only has to make a new low of the session (from the third bar on), and
 * volume is judged against the same minutes on recent days (`openVolProfile`, from 5-minute bars) instead of earlier bars of
 * the day, which do not exist yet, and only has to match them (`openVol` 1.0×: opening bars ran 0.6–1.4× of those minutes on
 * 15–16 Dec, so 1.3× would almost never fire). Never tested.
 */
export interface BounceBar { t: number; o: number; h: number; l: number; c: number; v: number }
export interface BounceArea {
  /** The flush bar (the low), the trigger bar, and the last bar the area holds to. */
  t1: number; tTrig: number; t2: number;
  /** The bar that made the low. */
  tLow: number;
  lo: number; hi: number;
  flushX: number; trigX: number; underVwapPct: number;
  /** Closed under the low later in the session. */
  broken: boolean;
  tip: string;
  /** B2: each bounce off this area after price had left it. */
  retests: { t: number; touch: number; x: number; tip: string }[];
  /** After a hammer B: the first up bar that closes out of the top of the area (owner, 16 Dec 2026: "it pushed out of the b band"). */
  push?: { t: number; tip: string };
  /** The bar size the area was found on (ms); 3 minutes unless set (1-minute bars at the open on 1m charts). */
  barMs?: number;
}
/** `lateX`: no B when the up bar closes more than this many average bar ranges (last 10 bars) above the low — the bounce
 *  already happened (owner, 16 Dec 2026: SOXL's 11:44 B came 3.9% off the 11:30 low). Hammers are the low bar itself: never late. */
export interface BounceOpts { look: number; flushVol: number; trigVol: number; window: number; minAvgBars: number; trig2Vol: number; leavePct: number; touchPct: number; gap: number; openVol: number; lateX?: number }
export const BOUNCE_DEFAULTS: BounceOpts = { look: 10, flushVol: 1.3, trigVol: 1.3, window: 8, minAvgBars: 4, trig2Vol: 0.9, leavePct: 0.5, touchPct: 0.3, gap: 3, openVol: 1.0, lateX: 2.5 };

const RTH_START = 570, RTH_END = 960, SKIP_OPEN = 15, OPEN_END = 600, OPEN_MIN_BARS = 2;

export type OpenVol = (date: string, mins: number) => number | null;
export function bounceAreas(bars: BounceBar[], clock: (ms: number) => { date: string; mins: number }, opts: BounceOpts = BOUNCE_DEFAULTS, swing = false, openVol?: OpenVol): BounceArea[] {
  const days = new Map<string, { b: BounceBar; mins: number }[]>();
  if (swing) days.set('all', bars.map(b => ({ b, mins: RTH_END })));
  else for (const b of bars) {
    const k = clock(b.t);
    if (k.mins < RTH_START || k.mins >= RTH_END) continue;
    let d = days.get(k.date);
    if (!d) { d = []; days.set(k.date, d); }
    d.push({ b, mins: k.mins });
  }
  const out: BounceArea[] = [];
  const early = !swing && !!openVol;
  for (const [date, rows] of days) {
    const n = rows.length;
    const vwap: number[] = [], avg: (number | null)[] = [];
    let pv = 0, vv = 0;
    for (let i = 0; i < n; i++) {
      const { b } = rows[i];
      pv += ((b.h + b.l + b.c) / 3) * b.v; vv += b.v;
      if (swing && i >= 20) { const o = rows[i - 20].b; pv -= ((o.h + o.l + o.c) / 3) * o.v; vv -= o.v; }   // rolling 20 bars
      vwap.push(vv > 0 ? pv / vv : b.c);
      const prior: number[] = [];
      for (let j = i - 1; j >= 0 && prior.length < 20; j--) if (rows[j].mins >= RTH_START + SKIP_OPEN) prior.push(rows[j].b.v);
      avg.push(prior.length >= opts.minAvgBars ? prior.reduce((a, x) => a + x, 0) / prior.length : null);
    }
    const isOpen = (i: number) => early && rows[i].mins < OPEN_END;
    const openX = rows.map(r => { if (!early || r.mins >= OPEN_END) return 0; const e = openVol!(date, r.mins); return e ? r.b.v / e : 0; });
    const x = (i: number) => (isOpen(i) ? openX[i] : avg[i] ? rows[i].b.v / avg[i]! : 0);
    const trigX = (j: number) => (isOpen(j) ? opts.openVol : opts.trigVol);
    // A hammer (owner, 16 Dec 2026, SOXL 9:53 ET): the bar that makes the low turns by itself, closing in the top third of its
    // range, over its open and the last close, on trigger volume.
    const hammer = (j: number) => { const r = rows[j].b; return j > 0 && r.h > r.l && r.c > r.o && r.c > rows[j - 1].b.c && (r.c - r.l) >= (r.h - r.l) * 2 / 3 && x(j) >= trigX(j); };
    let i = early ? OPEN_MIN_BARS : opts.look;
    while (i < n) {
      const b = rows[i].b;
      let prevLow = Infinity;
      if (i < opts.look && !isOpen(i)) { i++; continue; }
      for (let j = Math.max(0, i - opts.look); j < i; j++) prevLow = Math.min(prevLow, rows[j].b.l);
      if (!(b.l < prevLow && x(i) >= (isOpen(i) ? opts.openVol : opts.flushVol) && b.c < vwap[i])) { i++; continue; }
      // A flush. Follow it: a lower low moves it down; the first up bar on volume above the low is the trigger.
      let low = b.l, lowAt = i, flushX = x(i), trig = hammer(i) ? i : -1;
      for (let j = i + 1; trig < 0 && j < n && j - lowAt <= opts.window; j++) {
        const r = rows[j].b;
        if (r.l < low) { low = r.l; lowAt = j; flushX = Math.max(flushX, x(j)); if (hammer(j)) { trig = j; break; } continue; }
        if (r.c > r.o && r.c > rows[j - 1].b.c && x(j) >= trigX(j)) {
          let rng = 0, k = 0;
          for (let q = Math.max(0, j - 10); q < j; q++, k++) rng += rows[q].b.h - rows[q].b.l;
          if (opts.lateX && k && r.c - low > opts.lateX * (rng / k)) break;   // too late: the bounce already ran
          trig = j; break;
        }
      }
      if (trig < 0) { i = lowAt + 1; continue; }
      let baseClose = Infinity;
      for (let j = lowAt; j < trig; j++) baseClose = Math.min(baseClose, rows[j].b.c);
      let end = n - 1, broken = false;
      for (let j = trig + 1; j < n; j++) if (rows[j].b.c < low) { end = j; broken = true; break; }
      const ham = trig === lowAt;
      const top = ham ? Math.max(low, rows[trig].b.o) : Math.max(low, baseClose), retests: BounceArea['retests'] = [];
      // B2: left the area, came back to it (first touch .. last touch), then an up bar on volume after the first touch.
      let left = false, first = -1, lastTouch = -1, touchLow = Infinity, n2 = 0, lastSig = trig;
      const line = top * (1 + opts.touchPct / 100);
      for (let j = trig + 1; j < (broken ? end : n); j++) {
        const r = rows[j].b;
        if (!left) { if (r.c >= top * (1 + opts.leavePct / 100)) left = true; continue; }   // a close away from it, not a wick
        if (r.l <= line && j - lastSig >= opts.gap) { if (first < 0) first = j; lastTouch = j; touchLow = Math.min(touchLow, r.l); }   // not the base right after a B / B2
        if (first < 0) continue;
        if (j - lastTouch > opts.window) { first = -1; lastTouch = -1; touchLow = Infinity; continue; }   // drifted off without a turn
        if (j > first && r.c > r.o && r.c > rows[j - 1].b.c && x(j) >= opts.trig2Vol) {
          n2++;
          retests.push({ t: r.t, touch: touchLow, x: x(j), tip: `B2 — bounce off the bounce area (${low.toFixed(2)}–${top.toFixed(2)}), retest ${n2}: came back to ${touchLow.toFixed(2)} and held`
            + `\nThen an up bar on ${x(j).toFixed(1)}× volume · stop under ${low.toFixed(2)}${n2 >= 2 ? ' · later touches paid less on 15 Dec' : ''} · untested${swing ? ' on daily / weekly bars' : ''}` });
          left = false; first = -1; lastTouch = -1; touchLow = Infinity; lastSig = j;
        }
      }
      let push: BounceArea['push'];
      if (ham) for (let j = trig + 1; j < (broken ? end : n) && j - trig <= opts.window; j++) {
        const r = rows[j].b;
        if (r.c > r.o && r.c > rows[j - 1].b.c && r.c > top) {
          push = { t: r.t, tip: `Pushed out of the bounce area: closed ${r.c.toFixed(2)}, over its top ${top.toFixed(2)}, after the hammer B\nStop still under ${low.toFixed(2)} · untested` };
          break;
        }
      }
      const under = ((vwap[lowAt] - low) / vwap[lowAt]) * 100;
      const quick = trig === lowAt + 1;
      out.push({
        t1: rows[i].b.t, tTrig: rows[trig].b.t, t2: rows[end].b.t, tLow: rows[lowAt].b.t, lo: low, hi: top, retests, push,
        flushX, trigX: x(trig), underVwapPct: under, broken,
        tip: `B — bounce: flushed to ${low.toFixed(2)} on ${flushX.toFixed(1)}× volume, ${under.toFixed(1)}% under ${swing ? 'the 20-bar average price' : 'VWAP'}, ${i < opts.look ? 'a new low of the session' : `breaking the ${opts.look}-bar low`}`
          + `\n${ham ? 'Hammer: the low bar turned by itself, closing near its high' : quick ? 'Turned the very next bar' : `Held ${trig - lowAt - 1} bar${trig - lowAt - 1 === 1 ? '' : 's'} without a new low`}${ham ? ', on' : ', then an up bar on'} ${x(trig).toFixed(1)}× volume`
          + `\nStop under ${low.toFixed(2)}${broken ? ' · closed under it later' : ''} · from one day of SOXL / SOXS · untested${swing ? ' on daily / weekly bars' : ''}`
          + (isOpen(trig) ? '\nAt the open: volume against the same minutes on recent days (never tested)' : ''),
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

/** Expected volume of a `barMins`-minute bar at the open, from 5-minute bars: each minute gets a fifth of its 5-minute slot's average
 *  over the last `days` sessions before `date` (at least 2). Only for the first 30 minutes. */
export function openVolProfile(bars5: BounceBar[], clock: (ms: number) => { date: string; mins: number }, days = 5, barMins = 3): OpenVol {
  const byDay = new Map<string, Map<number, number>>();
  for (const b of bars5) {
    const k = clock(b.t);
    if (k.mins < RTH_START || k.mins >= OPEN_END) continue;
    let d = byDay.get(k.date);
    if (!d) { d = new Map(); byDay.set(k.date, d); }
    const slot = Math.floor((k.mins - RTH_START) / 5);
    d.set(slot, (d.get(slot) ?? 0) + b.v);
  }
  const dates = [...byDay.keys()].sort();
  return (date, mins) => {
    if (mins < RTH_START || mins >= OPEN_END) return null;
    const prior = dates.filter(d => d < date).slice(-days);
    if (prior.length < 2) return null;
    let sum = 0;
    for (let m = mins; m < mins + barMins && m < OPEN_END; m++) {
      const slot = Math.floor((m - RTH_START) / 5);
      const v = prior.map(d => byDay.get(d)!.get(slot)).filter((x): x is number => x != null);
      if (!v.length) return null;
      sum += v.reduce((a, x) => a + x, 0) / v.length / 5;
    }
    return sum > 0 ? sum : null;
  };
}

/* Yellow-curl B (owner, 16 Dec 2026: "mark the yellow curl B on the chart and get rid of the other Bs"). Keeps a 1-minute B only when
   its low went under the 3-minute bottom Bollinger Band (20, 2; the last finished 3-minute bar before the one holding the low) AND the
   CTT 3/10 fast line (SMA3 − SMA10 of the close) is a YELLOW bar — below zero and rising — on the 1-minute B bar and on the last
   finished 3-minute bar. Regular-hours bars only, as tested. 5-yr test (stop under the B low, out after 30 min, 0.05% cost): SOXL
   −0.15%/trade 2022–mid 2024, +0.27% mid 2024–2026, +0.26% in 2026 (77 trades, 35% win); SOXS +0.05 / −0.08 / +0.04. Did NOT hold in
   both halves or on both tickers. Areas without 1-minute bars behind them are dropped. */
export function curlFilter(areas: BounceArea[], bars1: BounceBar[], clock: (ms: number) => { date: string; mins: number }): BounceArea[] {
  const m1 = bars1.filter(b => { const m = clock(b.t).mins; return m >= RTH_START && m < RTH_END; });
  if (m1.length < 30) return [];
  const m3 = toThreeMin(m1);
  const sma = (x: number[], n: number) => { const o: number[] = []; let s = 0; x.forEach((v, i) => { s += v; if (i >= n) s -= x[i - n]; o.push(s / Math.min(n, i + 1)); }); return o; };
  const fast = (c: number[]) => { const a = sma(c, 3), b = sma(c, 10); return a.map((v, i) => v - b[i]); };
  const f1 = fast(m1.map(b => b.c)), c3 = m3.map(b => b.c), f3 = fast(c3);
  const mid = sma(c3, 20), low3 = c3.map((_, i) => { const w = c3.slice(Math.max(0, i - 19), i + 1); const sd = Math.sqrt(w.reduce((s, x) => s + (x - mid[i]) ** 2, 0) / w.length); return mid[i] - 2 * sd; });
  const i1 = new Map(m1.map((b, i) => [b.t, i])), i3 = new Map(m3.map((b, i) => [b.t, i]));
  const k3 = (t: number) => i3.get(Math.floor(t / 180_000) * 180_000);
  const yellow = (f: number[], i: number) => i > 0 && f[i] < 0 && f[i] > f[i - 1];
  return areas.filter(a => {
    const g = i1.get(a.tTrig), kl = k3(a.tLow), kt = k3(a.tTrig);
    if (g == null || kl == null || kt == null || kl < 1) return false;
    const done3 = (a.tTrig + 60_000) % 180_000 === 0 ? kt : kt - 1;   // the 3-minute bar the B bar closes, else the one before
    return a.lo < low3[kl - 1] && yellow(f1, g) && yellow(f3, done3);
  }).map(a => ({ ...a, tip: a.tip.replace(/\nStop under/, '\nYellow curl: low under the 3m bottom band, 3/10 yellow on 1m and 3m · 5-yr test: SOXL +0.26%/trade in 2026 but lost 2022–24, SOXS flat\nStop under') }));
}
