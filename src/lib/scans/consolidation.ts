// lib/scans/consolidation.ts — the 10/21 Consolidation scan, in one place.
//
// analyzeConsolidation and the helpers both analysers share (RS fraction,
// prior swing high, the plan serialiser, the row shape) move here verbatim
// from app/api/swing-candidates/run, so the historical backtest replays the
// rules production runs rather than a copy of them. The swing analyser in
// that route imports the same helpers back — still one definition of each.
//
// Pure: no fetch, no KV, no clock. Moved 11 Sep 2026; no behaviour change.

import { computeRMV } from '@/lib/indicators/rmv';
import { paceOf, etMinuteNow } from '@/lib/scans/checklist';
import { computeStage } from '@/lib/indicators/stage';
import { computeMoneyFlow, moneyFlowTrend } from '@/lib/indicators/moneyflow';
import { computeTradePlan } from '@/lib/indicators/tradeplan';
import { choppiness, CHOP_PERIOD_DEFAULT, CHOP_CHOP_MIN } from '@/lib/indicators/chop';
import { CONSOL, SWING } from '@/lib/scanConfig';

/* ADR at which a name is "wide" for the chop-trap read — a reporting
   threshold, not a gate, moved with the analyser that uses it. */
const CHOP_TRAP_MIN_ADR = 5;
import { type RsLookup } from '@/lib/indicators/rs';
import { cleanSectorDescription } from '@/lib/sectors';
import { sma, ema, atr, adrPct, stochK } from '@/lib/indicators/marketMath';

export const RS_GATE = 50;
export const RS_SATURATE = 90;

/* 0 at the gate, 1 at saturation, clamped. Multiplied by each analyzer's own
   RS weight — 35 on swing, 30 on consolidation — so the relative importance
   of relative strength inside each score is unchanged from v1.8. */
export const rsFraction = (rs: number): number =>
  Math.max(0, Math.min((rs - RS_GATE) / (RS_SATURATE - RS_GATE), 1));

export const SWING_HIGH_LOOKBACK = 63;
export const SWING_HIGH_EXCLUDE_RECENT = 5;

export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number; }
import { tightnessOf } from './tightness';
import { retest821Of, type Retest821 } from './retest821';

export interface SnapInfo {
  /** Minutes the snapshot trails the clock: 15 on Polygon, 0 on the shared real-time quotes (1 Dec 2026). */
  lag?: number;
  vwap: number | null;
  livePrice: number | null;
  changePct: number;
  vol: number;
}

export interface TradePlanOut {
  family?: string;
  trigger?: number | null;
  triggerLabel?: string;
  trail?: number | null;
  trailLabel?: string;
  stop?: number | null;
  stopPct?: number | null;
  target?: number | null;
  rMultiple?: number;
  resistanceR?: number | null;
  resistanceLabel?: string | null;
  clear?: boolean;
  collapsed?: boolean;
  overextended?: boolean;
  tradeable: boolean;
  note?: string;
}

export interface Candidate {
  tight5?: number | null;   // last 5 bars' span in ADRs (lib/scans/tightness)
  volDry?: number | null;   // last 3 bars' volume vs the 20 before
  retest821?: Retest821 | null;   // 8/21 cross → break → retest (lib/scans/retest821)
  symbol: string;
  name: string;
  sector: string;
  price: number;
  score: number;
  changePct: number;
  vol: number;
  dVol: number;
  rvol: number | null;
  rvolPace?: number | null;   // pace at the data's minute (27 Oct 2026)
  float: number | null;
  shortPct: number | null;
  daysToCover: number | null;
  mktCap: number | null;
  stage: string;
  vwapStatus: 'above' | 'below' | 'neutral';
  atrPct: number;
  adrPct?: number;
  // v1.9 — regime. Read the header before using this on Consolidation: a coil
  // scores high by construction and the value is descriptive there, not a
  // warning.
  chop14?: number | null;
  chopTrap?: boolean;
  rmv?: number | null;
  mf?: number | null;
  mfTrend?: number;
  rme?: number | null;
  pctOffHigh: number;
  distToEma21: number;
  distToEma10: number;
  aboveEma10: boolean;
  aboveEma21: boolean;
  stochK: number;
  rsRating: number;
  avgDollarVolM: number;
  goldenCross: boolean;
  ema21Rising: boolean;
  range10Pct?: number;
  coilRatio?: number;
  blueDot?: boolean;
  coilDays?: number | null;
  priorMovePct?: number | null;
  bvrRatio?: number | null;
  bvrReady?: boolean | null;
  ema1021GapPct?: number | null;
  catalyst?: string | null;
  catalystUrl?: string | null;
  thesis?: string | null;
  newsPublisher?: string | null;
  newsAge?: string | null;
  newsSentiment?: 'positive' | 'negative' | 'neutral' | null;
  // v1.8 — raw levels and the plan built from them.
  setupName?: string | null;
  /** 10/21 'U&R' rows: the level undercut and reclaimed ('10-day low', '50-day', '21 EMA'). */
  undercutOf?: string | null;
  ema10?: number | null;
  ema21?: number | null;
  ema50?: number | null;
  dayHigh?: number | null;
  dayLow?: number | null;
  priorSwingHigh?: number | null;
  plan?: TradePlanOut | null;
}

export const round2 = (v: number | null | undefined): number | null =>
  v == null || !Number.isFinite(v) ? null : parseFloat(v.toFixed(2));

// Serialises the planner output for the wire. Every numeric goes through
// round2 so a NaN sneaking out of a degenerate bar series cannot reach the
// component, where it would render as "NaN" in a price field.
export function serialisePlan(p: ReturnType<typeof computeTradePlan>): TradePlanOut {
  if (!p.tradeable) {
    return {
      tradeable: false,
      collapsed: p.collapsed,
      overextended: p.overextended,
      note: p.note,
      family: p.family,
    };
  }
  return {
    family: p.family,
    trigger: round2(p.trigger),
    triggerLabel: p.triggerLabel,
    trail: round2(p.trail ?? null),
    trailLabel: p.trailLabel ?? '',
    stop: round2(p.stop),
    stopPct: p.stopPct != null ? parseFloat(p.stopPct.toFixed(2)) : null,
    target: round2(p.target),
    rMultiple: p.rMultiple,
    resistanceR: p.resistanceR != null ? parseFloat(p.resistanceR.toFixed(2)) : null,
    resistanceLabel: p.resistanceLabel,
    clear: p.clear,
    collapsed: p.collapsed,
    overextended: p.overextended,
    tradeable: true,
    note: p.note,
  };
}

/* ---- Undercut & rally (added 27 Sep 2026) --------------------------------
   The 10/21 setup is a consolidation OR an undercut-and-rally: price drops
   under a key level (the shakeout), then closes back above it within a few
   bars. Rules are the ones replayed in scripts/backtest/mau-r.ts:
     undercut   the prior close above the level, a low below it, not more
                than 2 x ADR% below it (deeper is a breakdown)
     reclaim    today is the FIRST close back above it, within 3 sessions
     stop       the lowest low since the undercut
   Levels, steadiest first in the replay: the prior 10-day low, the 50-day,
   the 21 EMA. 5-year replay inside this scan's own filters: -0.03 / +0.18R
   per trade held 20 sessions (2022-mid 2025 / since), against -0.14 / +0.03R
   for the old range-high breakout plan. */
export type UndercutLevel = 'L10' | 'S50' | 'E21';
export const UNDERCUT_LABEL: Record<UndercutLevel, string> = { L10: '10-day low', S50: '50-day', E21: '21 EMA' };
export function detectUndercut(bars: Bar[], adr: number): { level: UndercutLevel; stop: number; daysAgo: number } | null {
  const n = bars.length;
  if (n < 70 || !(adr > 0)) return null;
  const closes = bars.map(b => b.c);
  const at: Record<UndercutLevel, (i: number) => number | null> = {
    L10: (i) => (i >= 10 ? Math.min(...bars.slice(i - 10, i).map(b => b.l)) : null),
    S50: (i) => sma(closes.slice(0, i + 1), 50),
    E21: (i) => ema(closes.slice(0, i + 1), 21),
  };
  const t = n - 1;
  for (const level of ['L10', 'S50', 'E21'] as UndercutLevel[]) {
    const S = at[level];
    const St = S(t);
    if (St == null || !(closes[t] > St)) continue;
    for (let u = t; u >= t - 3; u--) {
      const Su = S(u), Sp = S(u - 1);
      if (Su == null || Sp == null) continue;
      if (!(closes[u - 1] > Sp && bars[u].l < Su && bars[u].l >= Su * (1 - (2 * adr) / 100))) continue;
      let first = -1;
      for (let q = u; q <= t; q++) { const Sq = S(q); if (Sq != null && closes[q] > Sq) { first = q; break; } }
      if (first !== t) continue;
      return { level, stop: Math.min(...bars.slice(u, t + 1).map(b => b.l)), daysAgo: t - u };
    }
  }
  return null;
}

/* Buy at the current price, stop where the idea is wrong. The 5-year replay's
   next-open entry: a coil bought at its averages beat the old range-high
   breakout in both halves (trail 21: -0.05 / +0.12R vs -0.15 / +0.06R), and
   the range high sat 3-7% above the price, so the card told readers to buy
   after the move. The stop is floored at 0.5% of the price, as the replay's. */
export function atMarketPlan(price: number, stop: number | null, label: string, note: string, resistance?: number | null): TradePlanOut {
  if (stop == null || !(stop < price)) {
    return { family: 'at-market', tradeable: false, collapsed: true, overextended: false, note: 'No stop below the price.' };
  }
  const st = price - stop < price * 0.005 ? price * 0.995 : stop;
  const risk = price - st;
  const resR = resistance != null && resistance > price ? (resistance - price) / risk : null;
  return {
    family: 'at-market', trigger: round2(price), triggerLabel: label, trail: null, trailLabel: '',
    stop: round2(st), stopPct: parseFloat(((risk / price) * 100).toFixed(2)), target: round2(price + 2 * risk),
    rMultiple: 2, resistanceR: resR != null ? parseFloat(resR.toFixed(2)) : null,
    resistanceLabel: resR != null ? 'prior high' : null, clear: resR == null || resR >= 2,
    collapsed: false, overextended: false, tradeable: true, note,
  };
}

// Highest high in the lookback window, excluding the most recent few bars.
export function priorSwingHighOf(bars: Bar[]): number | null {
  if (bars.length < 20) return null;
  const end = bars.length - SWING_HIGH_EXCLUDE_RECENT;
  const start = Math.max(0, bars.length - SWING_HIGH_LOOKBACK);
  if (end <= start) return null;
  const win = bars.slice(start, end);
  if (win.length === 0) return null;
  return Math.max(...win.map(b => b.h));
}


export function analyzeConsolidation(
  symbol: string,
  bars: Bar[],
  rsLookup: RsLookup,
  details: any,
  shortData: any,
  snap: SnapInfo | undefined
): Candidate | null {
  if (bars.length < 210) return null;

  const closes = bars.map(b => b.c);
  const price = closes[closes.length - 1];

  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);
  const ema10 = ema(closes, 10);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const ema21Prev = ema(closes.slice(0, -3), 21);
  const atr14 = atr(bars, 14);
  const kVal = stochK(bars, 10, 4);

  if (!sma50 || !sma200 || !ema10 || !ema21 || !atr14 || kVal == null) return null;

  const atrPctVal = (atr14 / price) * 100;
  const adr = adrPct(bars, 20);

  /* Descriptive only — see the note on the return field below and the v1.9
     header. Computed because it costs nothing and the number is genuinely
     interesting for comparing one base against another (a coil at 66 is
     resolving faster than one at 80), but it is never a gate here and
     Consolidation1021 renders no CHOP filter. */
  const consChop = choppiness(bars, CHOP_PERIOD_DEFAULT);
  const rmv = computeRMV(bars, { lookback: 15 });
  // Money Flow matters most on this table: a tight coil with MF above 55 is
  // accumulation inside the base. The same coil under 45 is a name being
  // quietly distributed while it looks like it's resting.
  const mf = computeMoneyFlow(bars, { length: 21 });
  const mfTrend = moneyFlowTrend(bars, { length: 21, lookback: 5 });
  const hi52 = Math.max(...bars.slice(-252).map(b => b.h));
  const pctOffHigh = ((hi52 - price) / hi52) * 100;
  const distToEma21 = ((price - ema21) / ema21) * 100;
  const distToEma10 = ((price - ema10) / ema10) * 100;
  const ema21Rising = ema21Prev != null && ema21 > ema21Prev;

  const dollarVols = bars.slice(-20).map(b => b.c * b.v);
  const avgDollarVol = dollarVols.reduce((a, b) => a + b, 0) / dollarVols.length;
  const vols = bars.slice(-20).map(b => b.v).filter(v => v > 0);
  const avgVol = vols.length > 0 ? vols.reduce((a, b) => a + b, 0) / vols.length : 0;

  /* A lookup, not a calculation. Null means the name is unrated — below the
     ranking floor, or listed less than a quarter ago — and an unrated name
     fails the gate below rather than passing on a missing value. */
  const rsRating = rsLookup.get(symbol);

  const win10 = bars.slice(-10);
  const hi10 = Math.max(...win10.map(b => b.h));
  const lo10 = Math.min(...win10.map(b => b.l));
  const range10 = lo10 > 0 ? ((hi10 - lo10) / lo10) * 100 : 999;
  const coilRatio = atrPctVal > 0 ? range10 / atrPctVal : 999;

  const changePct = snap?.changePct ?? 0;

  const rawKAt = (offset: number): number => {
    const idx = bars.length - 1 - offset;
    if (idx < 9) return 50;
    const win = bars.slice(idx - 9, idx + 1);
    const hh = Math.max(...win.map(b => b.h));
    const ll = Math.min(...win.map(b => b.l));
    return hh === ll ? 50 : ((bars[idx].c - ll) / (hh - ll)) * 100;
  };
  const oversoldRecent = rawKAt(0) <= 25 || rawKAt(1) <= 25 || rawKAt(2) <= 25;
  const upDay = closes.length >= 2 && closes[closes.length - 1] > closes[closes.length - 2];
  const blueDot = oversoldRecent && upDay && price >= ema21;

  // --- Consolidation sub-row stats -------------------------------------------
  // DIC: count consecutive bars (from most recent backward) that stay inside
  // the 10-day high/low range. When a bar breaks outside, the coil started.
  let coilDays = 0;
  for (let i = bars.length - 1; i >= Math.max(0, bars.length - 30); i--) {
    if (bars[i].h <= hi10 * 1.005 && bars[i].l >= lo10 * 0.995) coilDays++;
    else break;
  }

  // PM: prior move — how far did price run before entering the coil?
  // Compare the close at the coil's start to the low of the 30 bars before it.
  const coilStartIdx = bars.length - coilDays;
  let priorMovePct: number | null = null;
  if (coilStartIdx > 30) {
    const preCoilBars = bars.slice(coilStartIdx - 30, coilStartIdx);
    const preLow = Math.min(...preCoilBars.map(b => b.l));
    const coilEntry = bars[coilStartIdx]?.c ?? price;
    if (preLow > 0) priorMovePct = +(((coilEntry - preLow) / preLow) * 100).toFixed(1);
  }

  // BVR: breakout volume readiness — is volume drying up inside the coil?
  // Ratio of recent 5-day avg volume to 20-day avg volume. Below 0.7 = dry.
  const vol5 = bars.slice(-5).map(b => b.v).filter(v => v > 0);
  const avg5 = vol5.length > 0 ? vol5.reduce((a, b) => a + b, 0) / vol5.length : 0;
  const bvrRatio = avgVol > 0 && avg5 > 0 ? +(avg5 / avgVol).toFixed(2) : null;
  const bvrReady = bvrRatio != null ? bvrRatio <= 0.7 : null;

  // 10/21%: signed gap between the 10 and 21 EMAs as a % of price.
  // Positive = 10 above 21 (stacked). Near zero = coiling into the cross.
  const ema1021GapPct = price > 0 ? +(((ema10 - ema21) / price) * 100).toFixed(2) : null;

  /* Shared by both setups: liquid, wide enough, strong, in an uptrend. */
  if (avgDollarVol < CONSOL.minDollarVol) return null;
  if (adr == null || adr < CONSOL.minAdrPct) return null;
  if (price < sma50 || price < sma200) return null;
  if (!(sma50 > sma200)) return null;
  if (!ema21Rising) return null;
  if (pctOffHigh > CONSOL.maxPctOffHigh) return null;
  if (rsRating == null || rsRating < RS_GATE) return null;
  /* Coil: resting at the averages in a tight range (the original gates). */
  const coilOk =
    Math.abs(distToEma10) <= CONSOL.maxDistToEma10 &&
    distToEma21 <= CONSOL.maxAboveEma21 && distToEma21 >= -CONSOL.maxBelowEma21 &&
    range10 <= CONSOL.maxRange10 && coilRatio <= CONSOL.maxCoilRatio &&
    Math.abs(changePct) <= CONSOL.maxDayChange;
  /* Undercut & rally: shook out under a key level and closed back above it. */
  const undercut = coilOk ? null : detectUndercut(bars, adr);
  if (!coilOk && !undercut) return null;

  /* --- Score v2 (11 Sep 2026) -------------------------------------------
     The old score paid 30 points for tightness, on the premise that a tighter
     coil is a better coil. Replayed over 7,472 distinct coils (Sep 2022 - Sep
     2026) that is exactly backwards, and it is why the table averaged -0.10R:

         coil 2-2.5x ATR   -0.15R      coil 3-3.5x ATR   +0.10R
         coil 2.5-3x       -0.16R      coil 3.5-4x       -0.02R (+0.22R trailing)
         stoch 25-50       -0.19R, breaks out 63% of the time
         stoch 75+         +0.04R, breaks out 89% of the time
         off-high 11-15%   -0.26R      off-high under 3%  -0.02R
         ADR 4-5.5%        -0.21R      ADR 3-4%           -0.06R
         money flow 65+    -0.19R      money flow 45-65   -0.07R

     Coil >= 3x ATR with the stochastic above 75 — price pressed against the
     top of its own range rather than resting in the middle — returned +0.13R
     in both halves. That is about 7% of the current table, and it is where the
     edge lives; everything else is the drag. The gates are untouched, so the
     net still catches the same coils: this only changes the order and, through
     the row tint, how loudly the table says which ones matter. */
  const coilScore = coilRatio >= 3 ? 30 : coilRatio >= 2.5 ? 8 : 0;
  const pressureScore = kVal >= 75 ? 20 : kVal >= 50 ? 5 : 0;
  const proxScore =
    (1 - Math.abs(distToEma10) / CONSOL.maxDistToEma10) * 5 +
    Math.max(0, 1 - Math.abs(distToEma21) / CONSOL.maxAboveEma21) * 5;
  const rsScore = rsRating >= 90 ? 10 : rsRating >= 80 ? 8 : rsRating >= 70 ? 3 : 0;
  const trendScore = pctOffHigh <= 3 ? 10 : pctOffHigh <= 7 ? 6 : pctOffHigh <= 11 ? 5 : -8;
  const rangeScore = adr >= 5.5 ? -12 : adr >= 4 ? -8 : 0;
  const gapScore = ema1021GapPct == null ? 0 : ema1021GapPct >= 0 && ema1021GapPct <= 1 ? 6 : ema1021GapPct <= 2.5 ? 2 : 0;
  const flowScore = mf != null && mf >= 65 ? -5 : 0;
  const score = Math.round(Math.max(0, Math.min(100,
    coilScore + pressureScore + proxScore + rsScore + trendScore + rangeScore + gapScore + flowScore)));

  const stage = computeStage(closes, { price: snap?.livePrice ?? price });
  const vol = snap?.vol || bars[bars.length - 1].v || 0;
  const rvolVal = avgVol > 0 && vol > 0 ? +(vol / avgVol).toFixed(2) : null;

  let vwapStatus: 'above' | 'below' | 'neutral' = 'neutral';
  if (snap?.vwap && snap?.livePrice) {
    vwapStatus = snap.livePrice >= snap.vwap ? 'above' : 'below';
  }

  const name = details?.results?.name || symbol;
  const mktCap = details?.results?.market_cap || null;
  if (mktCap && mktCap > 0 && mktCap < CONSOL.minMarketCap) return null;
  const float = details?.results?.share_class_shares_outstanding || (mktCap && price ? mktCap / price : null);
  const sector = cleanSectorDescription(details?.results?.sic_description, details?.results?.sector, details?.results?.industry);

  let shortPct: number | null = null;
  let daysToCover: number | null = null;
  const shortInterest = shortData?.results?.[0]?.short_interest;
  if (shortInterest && float) shortPct = +((shortInterest / float) * 100).toFixed(1);
  if (shortInterest && avgVol > 0) daysToCover = +(shortInterest / avgVol).toFixed(1);

  // --- TRADE PLAN (v1.8) ---------------------------------------------------
  // Tagged 'Coil' and passed the 10-day range high, which is the level this
  // base actually resolves through. Today's high would be an earlier and
  // looser entry — a tight coil prints several inside days before it breaks,
  // and buying each one is how you get chopped inside the base.
  //
  // Deliberately NOT tagged 'Blue Dot Rev' when blueDot fires. That would
  // route to the reversal family, which triggers off the 10 or 21 EMA — both
  // sitting below price on a coil that is holding its averages — and the
  // planner would report the entry as already passed. The dot describes the
  // condition; the range high is still where the trade begins.
  const lastBar = bars[bars.length - 1];
  const setupName = coilOk ? 'Coil' : 'U&R';
  const basePlan = computeTradePlan({
    price,
    adrPct: adr,
    atrPct: atrPctVal,
    changePct,
    ema10,
    ema21,
    ema50,
    dayHigh: lastBar?.h ?? null,
    rangeHigh: hi10,
    priorSwingHigh: priorSwingHighOf(bars),
    aboveEma10: price >= ema10,
    aboveEma21: price >= ema21,
    setupName: 'Coil',
  });
  /* Both setups buy at the averages now, not at the range high: the coil keeps
     the planner's stop (the one the replay measured), the undercut stops
     under its shakeout low. */
  const planOut: TradePlanOut = coilOk
    ? (basePlan.tradeable
        ? atMarketPlan(price, basePlan.stop, 'at the 10/21', 'Coiled at its averages: buy here, not on a breakout of the range.', priorSwingHighOf(bars))
        : serialisePlan(basePlan))
    : atMarketPlan(price, undercut!.stop, `reclaimed the ${UNDERCUT_LABEL[undercut!.level]}`,
        `Undercut the ${UNDERCUT_LABEL[undercut!.level]} ${undercut!.daysAgo === 0 ? 'today' : `${undercut!.daysAgo} day${undercut!.daysAgo > 1 ? 's' : ''} ago`} and closed back above it.`,
        priorSwingHighOf(bars));

  return {
    symbol,
    name,
    sector,
    ...tightnessOf(bars),   // swing checklist: tight & quiet (lib/scans/tightness)
    retest821: retest821Of(bars),   // 8/21 RETEST tag (lib/scans/retest821)
    /* 'U&R' rows: which level was undercut and reclaimed. */
    undercutOf: undercut ? UNDERCUT_LABEL[undercut.level] : null,
    price: +price.toFixed(2),
    score,
    changePct: +changePct.toFixed(2),
    vol,
    dVol: Math.round(price * vol),
    rvol: rvolVal,
    rvolPace: rvolVal != null ? +(paceOf(rvolVal, etMinuteNow() - (snap?.lag ?? 15)) as number).toFixed(2) : null,   // 27 Oct 2026
    float,
    shortPct,
    daysToCover,
    mktCap,
    stage,
    vwapStatus,
    atrPct: +atrPctVal.toFixed(2),
    adrPct: +adr.toFixed(2),
    /* Emitted, never filtered. A coil scores high here BY CONSTRUCTION —
       fourteen days of oscillation inside a tight range is exactly what the
       Choppiness Index is built to detect, and it is also exactly what
       qualified this row. Read it as a description of the base, not a
       verdict on it; coilRatio is the tightness measure that discriminates. */
    chop14: consChop != null ? +consChop.toFixed(1) : null,
    rmv,
    mf,
    mfTrend,
    pctOffHigh: +pctOffHigh.toFixed(1),
    distToEma21: +distToEma21.toFixed(2),
    distToEma10: +distToEma10.toFixed(2),
    aboveEma10: price >= ema10,
    aboveEma21: price >= ema21,
    stochK: +kVal.toFixed(1),
    rsRating,
    avgDollarVolM: Math.round(avgDollarVol / 1e6),
    goldenCross: sma50 > sma200,
    ema21Rising,
    range10Pct: +range10.toFixed(1),
    coilRatio: +coilRatio.toFixed(2),
    blueDot,
    coilDays,
    priorMovePct,
    bvrRatio,
    bvrReady,
    ema1021GapPct,
    setupName,
    ema10: round2(ema10),
    ema21: round2(ema21),
    ema50: round2(ema50),
    dayHigh: round2(lastBar?.h ?? null),
    dayLow: round2(lastBar?.l ?? null),
    priorSwingHigh: round2(priorSwingHighOf(bars)),
    plan: planOut,
  };
}

/* The market-wide prefilter: 45 sessions of grouped bars narrow the whole
   market to the tightest GROUPED.shortlistSize names before any per-ticker
   history is fetched. Moved verbatim with the analyser it feeds. */
/* Undercut & rally names shortlisted per run, on top of the coils. */
export const UR_SHORTLIST = 30;
/* Undercut & rally rows kept on the card, on top of CONSOL.finalSize coils. */
export const UR_KEEP = 15;

export const GROUPED = {
  days: 45,
  maxCalendarDays: 70,
  shortlistSize: 80,
};

export interface LiteBar { c: number; h: number; l: number; v: number; }

export function shortlistConsolidation(series: Map<string, LiteBar[]>): string[] {
  const emaLite = (closes: number[], period: number): number | null => {
    if (closes.length < period) return null;
    const k = 2 / (period + 1);
    let e = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < closes.length; i++) e = closes[i] * k + e * (1 - k);
    return e;
  };

  const atrPctLite = (bars: LiteBar[], period = 14): number | null => {
    if (bars.length < period + 1) return null;
    const trs: number[] = [];
    for (let i = 1; i < bars.length; i++) {
      const pc = bars[i - 1].c;
      trs.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - pc), Math.abs(bars[i].l - pc)));
    }
    let a = trs.slice(0, period).reduce((x, y) => x + y, 0) / period;
    for (let i = period; i < trs.length; i++) a = (a * (period - 1) + trs[i]) / period;
    const price = bars[bars.length - 1].c;
    return price > 0 ? (a / price) * 100 : null;
  };

  const adrPctLite = (bars: LiteBar[], period = 20): number | null => {
    if (bars.length < period) return null;
    const recent = bars.slice(-period);
    let sum = 0;
    let n = 0;
    for (const b of recent) {
      if (b.l > 0 && b.h > 0) { sum += b.h / b.l; n++; }
    }
    if (n === 0) return null;
    return ((sum / n) - 1) * 100;
  };

  const picks: { sym: string; ratio: number }[] = [];
  /* Undercut & rally candidates (27 Sep 2026): the coil gates below reject
     them by construction (a shakeout is neither tight nor at the 21 EMA), so
     they get their own loose pre-check here and the full rules in
     analyzeConsolidation / detectUndercut. Capped at UR_SHORTLIST by dollar
     volume: each shortlisted name costs three Polygon calls per run. */
  const urPicks: { sym: string; dv: number }[] = [];

  series.forEach((bars, sym) => {
    if (bars.length < 28) return;
    const closes = bars.map(b => b.c);
    const price = closes[closes.length - 1];
    if (price < SWING.minPrice || price > SWING.maxPrice) return;

    const dv = bars.slice(-20).map(b => b.c * b.v);
    const avgDollarVol = dv.reduce((a, b) => a + b, 0) / dv.length;
    if (avgDollarVol < CONSOL.minDollarVol) return;

    const adr = adrPctLite(bars, 20);
    if (adr == null || adr < CONSOL.minAdrPct) return;

    const e10 = emaLite(closes, 10);
    const e21 = emaLite(closes, 21);
    const e21Prev = emaLite(closes.slice(0, -3), 21);
    if (!e10 || !e21) return;

    const dist10 = ((price - e10) / e10) * 100;
    const dist21 = ((price - e21) / e21) * 100;
    if (e21Prev != null && e21 > e21Prev) {
      // A low under the 21 EMA or under the prior 10-day low in the last 4
      // sessions, and price back above that level now.
      const low4 = Math.min(...bars.slice(-4).map(b => b.l));
      const prior10Low = bars.length >= 15 ? Math.min(...bars.slice(-14, -4).map(b => b.l)) : null;
      const underE21 = low4 < e21 && price > e21;
      const underL10 = prior10Low != null && low4 < prior10Low && price > prior10Low;
      if (underE21 || underL10) urPicks.push({ sym, dv: avgDollarVol });
    }
    if (Math.abs(dist10) > CONSOL.maxDistToEma10) return;
    if (dist21 > CONSOL.maxAboveEma21 || dist21 < -CONSOL.maxBelowEma21) return;
    if (e21Prev != null && e21 <= e21Prev) return;

    const win10 = bars.slice(-10);
    const hi10 = Math.max(...win10.map(b => b.h));
    const lo10 = Math.min(...win10.map(b => b.l));
    const range10 = lo10 > 0 ? ((hi10 - lo10) / lo10) * 100 : 999;
    if (range10 > CONSOL.maxRange10) return;

    const aPct = atrPctLite(bars, 14);
    const ratio = aPct && aPct > 0 ? range10 / aPct : range10 / 3;
    if (ratio > CONSOL.maxCoilRatio) return;

    const prevClose = closes[closes.length - 2];
    const dayChg = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
    if (Math.abs(dayChg) > CONSOL.maxDayChange) return;

    picks.push({ sym, ratio });
  });

  picks.sort((a, b) => a.ratio - b.ratio);
  const coils = picks.slice(0, GROUPED.shortlistSize).map(p => p.sym);
  const coilSet = new Set(coils);
  urPicks.sort((a, b) => b.dv - a.dv);
  const urs = urPicks.filter(p => !coilSet.has(p.sym)).slice(0, UR_SHORTLIST).map(p => p.sym);
  return [...coils, ...urs];
}

/* ---- The swing analyser --------------------------------------------------
   Moved verbatim from app/api/swing-candidates/run on 11 Sep 2026, for the
   same reason as analyzeConsolidation above: the historical replay has to run
   the rules production runs, not a copy of them. It shares every helper in
   this file (RS fraction, prior swing high, the plan serialiser, the row
   shape), which is why the two live together. */
export function analyze(
  symbol: string,
  bars: Bar[],
  rsLookup: RsLookup,
  details: any,
  shortData: any,
  snap: SnapInfo | undefined
): Candidate | null {
  if (bars.length < 210) return null;

  const closes = bars.map(b => b.c);
  const price = closes[closes.length - 1];

  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);
  const ema10 = ema(closes, 10);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const ema21Prev = ema(closes.slice(0, -3), 21);
  const atr14 = atr(bars, 14);
  const kVal = stochK(bars, 10, 4);

  if (!sma50 || !sma200 || !ema10 || !ema21 || !atr14 || kVal == null) return null;

  const atrPctVal = (atr14 / price) * 100;
  const adr = adrPct(bars, 20);

  /* --- CHOP (v1.9) ------------------------------------------------------
     NO REVERSE NEEDED. getDailyBars fetches with sort=asc, so bars are
     already oldest-first, which is what choppiness() expects. The scanner
     route sorts descending and has to reverse a slice; this one does not.
     Silent either way — a wrongly ordered array returns a plausible number
     computed from the wrong end of the series — so the confirmation is that
     every other helper here treats bars[bars.length - 1] as today.

     THIS IS THE FILTER THAT MATTERS ON THE SWING TABLE. A pullback into a
     trending name and a pullback inside a range are indistinguishable on the
     EMAs and behave nothing alike. Nothing else computed here separates
     them. */
  const chop14 = choppiness(bars, CHOP_PERIOD_DEFAULT);

  const rmv = computeRMV(bars, { lookback: 15 });
  // Money Flow (21) — on a pullback candidate this is the key confirmation:
  // price pulling back with MF still above 55 is orderly profit-taking, not
  // distribution.
  const mf = computeMoneyFlow(bars, { length: 21 });
  const mfTrend = moneyFlowTrend(bars, { length: 21, lookback: 5 });
  const hi52 = Math.max(...bars.slice(-252).map(b => b.h));
  const pctOffHigh = ((hi52 - price) / hi52) * 100;
  const distToEma21 = ((price - ema21) / ema21) * 100;
  const distToEma10 = ((price - ema10) / ema10) * 100;
  const ema21Rising = ema21Prev != null && ema21 > ema21Prev;

  const dollarVols = bars.slice(-20).map(b => b.c * b.v);
  const avgDollarVol = dollarVols.reduce((a, b) => a + b, 0) / dollarVols.length;

  const vols = bars.slice(-20).map(b => b.v).filter(v => v > 0);
  const avgVol = vols.length > 0 ? vols.reduce((a, b) => a + b, 0) / vols.length : 0;

  /* A lookup, not a calculation. Null means the name is unrated — below the
     ranking floor, or listed less than a quarter ago — and an unrated name
     fails the gate below rather than passing on a missing value. */
  const rsRating = rsLookup.get(symbol);

  if (avgDollarVol < SWING.minAvgDollarVol) return null;
  if (price < sma50) return null;
  if (price < sma200) return null;
  if (atrPctVal < SWING.minAtrPct || atrPctVal > SWING.maxAtrPct) return null;
  if (pctOffHigh < SWING.minPctOffHigh || pctOffHigh > SWING.maxPctOffHigh) return null;
  if (Math.abs(distToEma21) > SWING.maxDistToEma21) return null;
  if (kVal > SWING.maxStochK) return null;
  if (rsRating == null || rsRating < RS_GATE) return null;

  /* --- Score v2 (11 Sep 2026) -------------------------------------------
     Measured on 3,224 replayed rows (Sep 2022 - Sep 2026, next-open entry
     trailing the 21 EMA), both halves of the period agreeing:

         RS 95+              +0.94R, 16.3% ran +50%
         RS 85-94            -0.03R  <- the old linear ladder's second-best band
         Money Flow 65+      +0.53R, 13.8%
         Money Flow 45-55    +0.03R
         Stage 1 base        -0.19R, 5.5%  <- the only losing bucket
         stochastic under 15 +0.25R vs +0.13R at 15-25

     So RS goes step-shaped instead of linear (the middle of the range carried
     no information), money flow enters the score for the first time, a Stage 1
     base takes a hard penalty rather than passing unremarked, and the deepest
     washouts score best rather than worst. */
  const rsScore = rsRating >= 95 ? 35 : rsRating >= 85 ? 18 : rsRating >= 70 ? 20 : rsFraction(rsRating) * 20;
  const pullbackScore =
    (1 - Math.abs(distToEma21) / SWING.maxDistToEma21) * 10 +
    (1 - kVal / SWING.maxStochK) * 15;
  const flowScore = mf == null ? 0 : mf >= 65 ? 15 : mf >= 55 ? 8 : mf >= 45 ? 0 : 4;
  const volScore = Math.max(0, (1 - Math.abs(atrPctVal - 2.5) / 3.0) * 12);
  const trendScore = (sma50 > sma200 ? 8 : 0) + (ema21Rising ? 5 : 0);
  const stageForScore = computeStage(closes, { price: snap?.livePrice ?? price });
  const stagePenalty = stageForScore.startsWith('Stage 1') ? -20 : 0;
  const score = Math.round(Math.max(0, rsScore + pullbackScore + flowScore + volScore + trendScore + stagePenalty));

  // Live snapshot price when available — the 30 and 50 SMAs sit close
  // together, so a stale close misclassifies 2A/2B.
  const stage = stageForScore;

  const changePct = snap?.changePct ?? 0;
  const vol = snap?.vol || bars[bars.length - 1].v || 0;
  const rvolVal = avgVol > 0 && vol > 0 ? +(vol / avgVol).toFixed(2) : null;

  let vwapStatus: 'above' | 'below' | 'neutral' = 'neutral';
  if (snap?.vwap && snap?.livePrice) {
    vwapStatus = snap.livePrice >= snap.vwap ? 'above' : 'below';
  }

  const name = details?.results?.name || symbol;
  const mktCap = details?.results?.market_cap || null;
  const float = details?.results?.share_class_shares_outstanding || (mktCap && price ? mktCap / price : null);
  const sector = cleanSectorDescription(details?.results?.sic_description, details?.results?.sector, details?.results?.industry);

  let shortPct: number | null = null;
  let daysToCover: number | null = null;
  const shortInterest = shortData?.results?.[0]?.short_interest;
  if (shortInterest && float) shortPct = +((shortInterest / float) * 100).toFixed(1);
  if (shortInterest && avgVol > 0) daysToCover = +(shortInterest / avgVol).toFixed(1);

  // --- TRADE PLAN (v1.8) ---------------------------------------------------
  // Tagged 'EMA PB', which resolves to the first-touch family and triggers
  // off today's high. This is a pullback into a rising trend: price has
  // already come back to the 10/21 and the entry is the level that says the
  // pullback is finished, not a moving average it is already sitting on.
  const lastBar = bars[bars.length - 1];
  const setupName = 'EMA PB';
  /* Undercut & rally (9 Oct 2026): the same check as the 10/21 table's —
     a shakeout under the prior 10-day low, the 50-day or the 21 EMA, closed
     back above today. A label only: it does not change which names pass or
     their score. */
  const undercut = adr != null ? detectUndercut(bars, adr) : null;
  const plan = computeTradePlan({
    price,
    adrPct: adr,
    atrPct: atrPctVal,
    changePct,
    ema10,
    ema21,
    ema50,
    dayHigh: lastBar?.h ?? null,
    priorSwingHigh: priorSwingHighOf(bars),
    aboveEma10: price >= ema10,
    aboveEma21: price >= ema21,
    setupName,
  });

  return {
    symbol,
    name,
    sector,
    ...tightnessOf(bars),   // swing checklist: tight & quiet (lib/scans/tightness)
    retest821: retest821Of(bars),   // 8/21 RETEST tag (lib/scans/retest821)
    price: +price.toFixed(2),
    score,
    changePct: +changePct.toFixed(2),
    vol,
    dVol: Math.round(price * vol),
    rvol: rvolVal,
    rvolPace: rvolVal != null ? +(paceOf(rvolVal, etMinuteNow() - (snap?.lag ?? 15)) as number).toFixed(2) : null,   // 27 Oct 2026
    float,
    shortPct,
    daysToCover,
    mktCap,
    stage,
    vwapStatus,
    atrPct: +atrPctVal.toFixed(2),
    adrPct: adr != null ? +adr.toFixed(2) : undefined,
    chop14: chop14 != null ? +chop14.toFixed(1) : null,
    chopTrap: chop14 != null && adr != null && adr >= CHOP_TRAP_MIN_ADR && chop14 >= CHOP_CHOP_MIN,
    rmv,
    mf,
    mfTrend,
    pctOffHigh: +pctOffHigh.toFixed(1),
    distToEma21: +distToEma21.toFixed(2),
    distToEma10: +distToEma10.toFixed(2),
    aboveEma10: price >= ema10,
    aboveEma21: price >= ema21,
    stochK: +kVal.toFixed(1),
    rsRating,
    avgDollarVolM: Math.round(avgDollarVol / 1e6),
    goldenCross: sma50 > sma200,
    ema21Rising,
    setupName,
    undercutOf: undercut ? UNDERCUT_LABEL[undercut.level] : null,
    ema10: round2(ema10),
    ema21: round2(ema21),
    ema50: round2(ema50),
    dayHigh: round2(lastBar?.h ?? null),
    dayLow: round2(lastBar?.l ?? null),
    priorSwingHigh: round2(priorSwingHighOf(bars)),
    plan: serialisePlan(plan),
  };
}
