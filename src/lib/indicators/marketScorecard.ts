/* The market scorecard values — tone, T2108, breadth participation, high/low
 * balance, VIX. Everything the dashboard strip and the analyst page's 8-cell
 * grid render.
 *
 * These were previously written out separately in Scorecard.tsx,
 * AnalystBrief.tsx and the briefing email. Tone was three byte-identical
 * copies of a nine-constant formula. T2108 was worse: the two pages used the
 * same words for different ranges, so a reading of 28 was "OVERSOLD" on one
 * and "WASHED" on the other.
 */

import { isTradingDay, closeMinutes } from '@/lib/marketCalendar';

export type CellTone = 'green' | 'amber' | 'red' | 'slate';

/* ---- Market tone ---------------------------------------------------------

   Weighted index move, with volatility and crypto as risk-appetite tells and
   breadth as a confirmation nudge. SPY carries the most weight, IWM the least
   — a small-cap-only move is not the market. VIX only counts when it moves
   more than 2%, below which it is noise; it is inverted, since rising fear is
   a bearish input. */
export interface ToneQuotes { [id: string]: { pct?: number | null } | undefined }

export function marketToneScore(
  getPct: (id: string) => number,
  breadthScore: number | null | undefined,
): number {
  const eqScore = (getPct('SPY') * 3.0) + (getPct('QQQ') * 2.5) + (getPct('IWM') * 1.0);
  const vixPct = getPct('VIX');
  const volScore = Math.abs(vixPct) > 2 ? (vixPct * -0.6) : 0;
  const cryptoScore = (getPct('BTC') * 0.25);
  const breadthAdj = typeof breadthScore === 'number' ? ((breadthScore - 3) / 3) * 1.5 : 0;
  return eqScore + volScore + cryptoScore + breadthAdj;
}

export type MarketTone = 'BULLISH' | 'NEUTRAL' | 'BEARISH';

export const toneFromScore = (total: number): MarketTone =>
  total >= 1.0 ? 'BULLISH' : total <= -1.0 ? 'BEARISH' : 'NEUTRAL';

/** Convenience: score and label in one call, from a quotes map. */
export function marketTone(quotes: ToneQuotes, breadthScore: number | null | undefined): {
  score: number;
  tone: MarketTone;
} {
  const getPct = (id: string) => quotes[id]?.pct || 0;
  const score = marketToneScore(getPct, breadthScore);
  return { score, tone: toneFromScore(score) };
}

export const toneCellTone = (t: MarketTone): CellTone =>
  t === 'BULLISH' ? 'green' : t === 'BEARISH' ? 'red' : 'amber';

/* ---- Share of stocks above their 40-day average (was labelled "T2108") ---

   Percentage of stocks above their 40-day moving average. The reader sees it
   as "Above 40-day"; "T2108" is the indicator's trade name and means nothing
   to anyone who has not already met it.

   The ZONE WORDS below are display only — nothing compares them. The
   producer's own lowercase zone strings (computeT2108 in swing-candidates/run)
   are a separate vocabulary that the analyst brief tests against, and they
   are unchanged.

   THE COLOURS ARE MEASURED (24 Sep 2026, scripts/backtest/analyze-t2108.ts,
   every breakout trade across six scans, Oct 2021 - Sep 2026, trail-21 R,
   first two-thirds vs last third of the period):
     20% or lower   GREEN   paid for 4 of 6 scans in both halves —
                            Stocks in Play/Daily +0.17/+0.24, 10/21 +0.33/+0.19,
                            VCP +0.14/+0.20, EP9M +0.26/+0.06.
     20-35%         NEUTRAL was painted green; mixed to negative in practice
                            (Swing -0.20/-0.10). It had not earned the colour.
     35-65%         NEUTRAL
     65-80%         NEUTRAL was amber (caution); it is the SECOND-best zone for
                            Stocks in Play/Daily (+0.04/+0.35). Not a warning.
     above 80%      RED     the worst zone for every scan (-0.25 to -0.65) —
                            but every such day falls in ONE stretch, the late-
                            2021 top. Kept red, and the label says so. */
export function t2108ZoneLabel(v: number | null, _producerZone?: string): string {
  if (v == null) return 'NO DATA';
  if (v <= 10) return 'WASHED OUT';
  if (v <= 20) return 'VERY OVERSOLD';
  if (v <= 35) return 'OVERSOLD';
  if (v <= 65) return 'NEUTRAL';
  if (v <= 80) return 'STRETCHED';
  return 'OVERHEATED';
}

export function t2108TextColor(v: number | null): string {
  if (v == null) return 'text-slate-500';
  if (v <= 10) return 'text-purple-400';
  if (v <= 20) return 'text-emerald-400';
  if (v <= 80) return 'text-slate-200';
  return 'text-rose-400';
}

export function t2108CardStyle(v: number | null): { bg: string; border: string } {
  if (v == null) return { bg: 'bg-[#161c2a]/60', border: 'border-white/5' };
  if (v <= 20) return { bg: 'bg-emerald-950/10', border: 'border-emerald-500/20' };
  if (v <= 80) return { bg: 'bg-[#161c2a]/60', border: 'border-white/10' };
  return { bg: 'bg-rose-950/10', border: 'border-rose-500/20' };
}

export function t2108CellTone(v: number | null): CellTone {
  if (v == null) return 'slate';
  if (v <= 20) return 'green';
  if (v <= 80) return 'slate';
  return 'red';
}

/* What each zone means, in one line — tooltip only, measured claims only. */
export function t2108Note(v: number | null): string {
  if (v == null) return '';
  if (v <= 20) return 'Very few stocks are above their 40-day average. Over four years, breakouts in 4 of 6 scans did better than usual from here, in both halves of the period.';
  if (v <= 80) return 'Over four years, readings in this range did not reliably help or hurt breakouts.';
  return 'Almost every stock is above its 40-day average. The worst range for every scan over four years — but all of those days come from one stretch, the late-2021 top.';
}

/* ---- Breadth -------------------------------------------------------------

   The 0-6 score arrives from the scanner; only its presentation lives here.
   Signal cutoffs (>= 4 GREEN, <= 2 RED) are the producer's, and the numeric
   token colouring below matches them — previously the dashboard called 2/6
   amber and the analyst page called it rose, neither agreeing with the
   GREEN/NEUTRAL/RED the same payload carried. */
export const breadthSignalTone = (signal: string | null | undefined): CellTone =>
  signal === 'GREEN' ? 'green' : signal === 'RED' ? 'red' : 'amber';

export function breadthScoreColor(score: number | null | undefined): string {
  if (score == null) return 'text-slate-500';
  if (score >= 4) return 'text-emerald-400';
  if (score <= 2) return 'text-rose-400';
  return 'text-amber-400';
}

/* ---- Participation percentages -------------------------------------------

   Two ladders, deliberately distinct and now explicitly named rather than
   drifting apart by accident:

   - PARTICIPATION (60/40) is symmetric around an even tape. Used for the bar
     strips, where the bar's own position already shows the midpoint.
   - CELL (advancers 60/50, highs 65/50) treats "barely more than half" as a
     warning rather than a positive, because a bare cell has no midpoint
     reference to argue with. */
export function participationColor(v: number): string {
  return v >= 60 ? 'text-emerald-400' : v <= 40 ? 'text-rose-400' : 'text-amber-400';
}

export function participationBg(v: number): string {
  return v >= 60
    ? 'bg-emerald-500/10 border-emerald-500/20'
    : v <= 40
      ? 'bg-rose-500/10 border-rose-500/20'
      : 'bg-amber-500/10 border-amber-500/20';
}

export const BREADTH_TICK_LOW = 40;
export const BREADTH_TICK_HIGH = 60;

/** Share of advancers, as a percentage of advancers + decliners. */
export function advPct(advancers: number | null | undefined, decliners: number | null | undefined): number {
  const a = advancers ?? 0;
  const d = decliners ?? 0;
  const total = a + d;
  return total > 0 ? (a / total) * 100 : 50;
}

export const advCellTone = (pct: number): CellTone =>
  pct >= 60 ? 'green' : pct >= 50 ? 'amber' : 'red';

/** Share of new highs, as a percentage of new highs + new lows. */
export function highsPct(newHighs: number | null | undefined, newLows: number | null | undefined): number {
  const h = newHighs ?? 0;
  const l = newLows ?? 0;
  const total = h + l;
  return total > 0 ? (h / total) * 100 : 50;
}

export const highsCellTone = (pct: number): CellTone =>
  pct >= 65 ? 'green' : pct >= 50 ? 'amber' : 'red';

/* ---- Market Monitor -------------------------------------------------------

   Today's 4% breakouts against today's 4% breakdowns, counted on a stricter
   universe than the A/D line — close >= $3, volume >= 100k. That filter is
   the whole point: a $1.20 stock moving four cents clears a 4% move without
   meaning anything, and those names dominate the raw count.

   The 5-day ratio rides alongside as the smoothing leg — five sessions of
   breakouts over five sessions of breakdowns. A ratio rather than a
   difference, so it reads the same whether the tape is producing 400 signals
   a day or 40. */
export interface MarketMonitor {
  ratio5: number | null;
  up5: number | null;
  down5: number | null;
  days: number;
  up4: number | null;
  down4: number | null;
  quarter25: number | null;
}

export function marketMonitorOf(raw: any): MarketMonitor | null {
  if (!raw || raw.mm4Up == null) return null;
  const up5 = raw.mm5Up ?? null;
  const down5 = raw.mm5Down ?? null;
  /* A zero denominator is a real reading, not an error — five sessions with
     no 4% breakdowns at all is about as one-sided as breadth gets. Reported
     as null so the cell shows the count rather than Infinity. */
  const ratio5 = up5 != null && down5 != null && down5 > 0 ? up5 / down5 : null;
  return {
    ratio5,
    up5,
    down5,
    days: raw.mm5Days ?? 0,
    up4: raw.mm4Up ?? null,
    down4: raw.mm4Down ?? null,
    quarter25: raw.mm25Quarter ?? null,
  };
}

/** Today's up vs down — the card background color. */
export function mmTodayTone(up: number | null, down: number | null): CellTone {
  if (up == null || down == null) return 'slate';
  if (up > down) return 'green';
  if (down > up) return 'red';
  return 'amber';
}

/* 1.0 is parity. The bands sit either side of it rather than at it, because a
   ratio hovering at exactly even is the least actionable reading there is. */
export function mmCellTone(ratio: number | null): CellTone {
  if (ratio == null) return 'slate';
  if (ratio >= 1.5) return 'green';
  if (ratio >= 0.9) return 'amber';
  return 'red';
}

export function mmRatioLabel(mm: MarketMonitor): string {
  if (mm.ratio5 != null) return mm.ratio5.toFixed(2);
  if (mm.up5 != null && mm.up5 > 0) return '∞';
  return '—';
}

/* ---- McClellan ----------------------------------------------------------- */

export function mkmCellTone(mkm: number, signal: number, rising: boolean): CellTone {
  if (mkm > signal && rising) return 'green';
  if (mkm < signal && !rising) return 'red';
  return 'amber';
}

/* ---- VIX ----------------------------------------------------------------- */

export const vixCellTone = (price: number): CellTone =>
  price >= 25 ? 'red' : price >= 18 ? 'amber' : 'green';

export const vixPctTone = (pct: number): CellTone =>
  pct >= 0.5 ? 'red' : pct <= -0.5 ? 'green' : 'amber';

/** Tickers where a rising price is a bearish signal. */
export const INVERSE_TICKERS = new Set(['VIX', 'UVXY', 'SQQQ', 'SPXS', 'SDOW', 'SOXS']);

/* ---- Tape Direction ------------------------------------------------

   Three-signal algo/institutional detection:

   1. VIX-ES CORRELATION — the original signal. VIX pricing drives ~90% of
      S&P algorithmic volume. Rising VIX = put demand = sell programs.
      Reference: SPY/QQQ vs previous-day low (PDL), both from Polygon's
      snapshot `prevDay`. VIX has no previous-day level — it is an index and
      this plan has no Polygon indices entitlement — so its day move stands in
      for one when judging whether a break is being hedged.

   2. VIX VELOCITY — a VIX move of 3%+ intraday is algo-driven, not retail.
      Retail traders don't move the VIX 3% in a session. When VIX spikes
      that fast, market makers are delta-hedging options flow, which IS the
      algorithm. Replaces the old ±0.5% PRESSURE ON/OFF with a tiered read.

   3. VOLUME ANOMALY — SPY volume > 1.5× its 20-day average means large
      blocks are moving. Direction (positive or negative day) determines
      whether it is accumulation or distribution.

   4. VIX TERM STRUCTURE — VIX vs VIX9D. When VIX > VIX9D (backwardation),
      institutions are bidding up short-dated protection: hedging urgency.
      When VIX < VIX9D (contango), hedges are being unwound. Optional —
      degrades to the other signals when VIX9D is unavailable, which is the
      case today: VIX9D is a Polygon index and the plan does not carry them,
      so HEDGING cannot currently fire. */

export type TapeDirSetup =
  | 'BEAR TRAP'
  | 'CONFIRMED ↓'
  | '1% DIVG'
  | 'EXHAUSTION'
  | 'HEDGING'
  | 'ALGO SELL'
  | 'ALGO BUY'
  | 'DISTRIBUTION'
  | 'ACCUMULATION'
  | 'FLIGHT TO SAFETY'
  | 'ROTATION'
  | 'RISK ON'
  | 'FLOW IN'
  | 'FLOW OUT'
  | 'LARGE BUYERS'
  | 'LARGE SELLERS'
  | 'PRESSURE ON'
  | 'PRESSURE OFF'
  | 'CLEAR';

export type TapeDirSignal = 'BULLS' | 'BEARS' | 'NEUTRAL';

export interface TapeDirOpts {
  vix9dPrice?: number | null;
  spyVolume?: number | null;
  spyAvgVolume?: number | null;
  /** SPY Chaikin money flow, 0-100 centred on 50. See lib/indicators/moneyflow. */
  spyMoneyFlow?: number | null;
  /** QQQ money flow, same scale. */
  qqqMoneyFlow?: number | null;
  /** Day move of the long-bond proxy, percent. Duration demand. */
  tltPct?: number | null;
  /** Day move of the gold proxy, percent. The other haven. */
  gldPct?: number | null;
  /** Webull large-order buy share for today, 0-1 (dollars bought / all
      large-order dollars). See readCapitalFlow. */
  spyLargeBuyShare?: number | null;
  qqqLargeBuyShare?: number | null;
  /** Whether the large-order reading is mature enough to drive the signal.
      Defaults to largeOrdersReady() — after 11:00 ET on a session day. */
  largeOrdersReady?: boolean;
}

/* Large-order thresholds. Buy share above 60% = size is buying, below 40% =
   size is selling. The 40-60 middle is not a signal, as with money flow. */
const LO_BUY = 0.60;
const LO_SELL = 0.40;
/* The reading is a running total from the open, so before this hour it is a
   handful of prints and swings wildly. It stays visible in the tooltip; it
   just does not get a vote. */
export const LARGE_ORDERS_READY_HOUR_ET = 11;

export function largeOrdersReady(now: Date = new Date()): boolean {
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const dow = et.getDay();
  if (dow === 0 || dow === 6) return false;
  const h = et.getHours() + et.getMinutes() / 60;
  return h >= LARGE_ORDERS_READY_HOUR_ET && h < 20;
}

/* Reduce Webull's daily capital-flow rows (oldest first, newest last) to
   today's large-order reading. Large orders are the institutional-sized
   bucket; medium and small are ignored here on purpose. */
export type CapitalFlowRead = { buyShare: number; net: number; trend: number; date: string };
export function readCapitalFlow(rows: any): CapitalFlowRead | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const share = (r: any): number | null => {
    const inn = Number(r?.largeIn), out = Number(r?.largeOut);
    return inn + out > 0 ? inn / (inn + out) : null;
  };
  const last = rows[rows.length - 1];
  const sh = share(last);
  if (sh == null) return null;
  const prev = rows.length > 1 ? share(rows[rows.length - 2]) : null;
  const trend = prev == null ? 0 : sh - prev > 0.02 ? 1 : prev - sh > 0.02 ? -1 : 0;
  return { buyShare: sh, net: Number(last.largeIn) - Number(last.largeOut), trend, date: String(last.date || '') };
}

/* Matches the noise floor `marketToneScore` applies to VIX. */
const VIX_PRESSURE_PCT = 2;

/* Money-flow bands, taken from the thresholds moneyflow.ts documents:
   above 60 is strong accumulation, below 40 strong distribution. The mild
   40-60 band is deliberately not a signal. */
const MF_ACCUM = 60;
const MF_DISTRIB = 40;

/* Cross-asset. Bonds are far less volatile than equities, so a third of a
   percent on the long end is a real duration bid where the same number on SPY
   would be noise. */
const EQUITY_MOVE_PCT = 0.5;
const TLT_BID_PCT = 0.3;
const GLD_BID_PCT = 0.5;

export function tapeDirSetup(
  spyPrice: number, spyPdl: number | null, spyPct: number,
  qqqPrice: number, qqqPdl: number | null,
  vixPrice: number, vixPdh: number | null, vixPct: number,
  opts?: TapeDirOpts,
): TapeDirSetup {
  if (spyPct >= 1 && vixPct >= 1) return '1% DIVG';
  if (spyPct <= -1 && vixPct <= -1) return 'EXHAUSTION';

  const spyBrokePdl = spyPdl != null && spyPrice < spyPdl;
  const qqqBrokePdl = qqqPdl != null && qqqPrice < qqqPdl;

  /* Is volatility confirming the break? Prefer the previous-day high when it
     is available, but this plan has no Polygon indices entitlement, so VIX
     carries no level and the day's move stands in for it.

     THE ABSENCE OF A LEVEL MUST NOT READ AS "NOT CONFIRMING". The old code
     wrote `!vixAbovePdh`, which was true whenever the level was missing — so
     once the index levels started arriving, every genuine breakdown would have
     been labelled BEAR TRAP, a bullish read, on the strength of data that was
     simply absent. Confirming and dismissive are now separate tests with an
     ambiguous band between them that falls through to the rest of the chain. */
  const vixConfirming = vixPdh != null ? vixPrice >= vixPdh : vixPct >= 1;
  const vixDismissive = vixPdh != null ? vixPrice < vixPdh : vixPct <= 0;

  if (spyBrokePdl && qqqBrokePdl && vixConfirming) return 'CONFIRMED ↓';
  if (spyBrokePdl && vixDismissive) return 'BEAR TRAP';

  const v9d = opts?.vix9dPrice;
  if (v9d != null && v9d > 0 && vixPrice / v9d > 1.05) return 'HEDGING';

  const volRatio = opts?.spyVolume && opts?.spyAvgVolume && opts.spyAvgVolume > 0
    ? opts.spyVolume / opts.spyAvgVolume
    : null;

  if (vixPct >= 3 && spyPct <= -0.75) return 'ALGO SELL';
  if (vixPct <= -3 && spyPct >= 0.75) return 'ALGO BUY';

  if (volRatio != null && volRatio >= 1.5) {
    return spyPct < -0.1 ? 'DISTRIBUTION' : spyPct > 0.1 ? 'ACCUMULATION' : 'PRESSURE ON';
  }

  /* THE FALLBACK MUST NOT FIRE ON NOISE. This branch catches everything the
     rules above did not, so its threshold decides the card's resting state.
     At the old +/-0.5% it caught nearly every session — VIX clears half a
     percent most days — which made BULLS or BEARS the default reading and left
     the card directional on nothing. It also contradicted `marketToneScore` in
     this same file, which ignores VIX moves under 2% as noise.

     Both now use 2%. Below that the card says CLEAR, which is the honest
     answer when no rule has actually matched. */
  /* CROSS-ASSET — is the money leaving equities, or moving inside them?

     Nothing else on this card can tell those apart. A decline with the long
     end bid and gold bid is capital going to safety; the same decline with
     bonds also falling is rotation, and the index number overstates it. That
     distinction is the whole reason ROTATION reads NEUTRAL rather than bearish
     — it is a fall the card is explicitly declining to call directional.

     Same-day, so it ranks below today's volume and velocity reads but above
     the 21-session flow. */
  const tlt = opts?.tltPct;
  const gld = opts?.gldPct;
  const havenBid = (tlt != null && tlt >= TLT_BID_PCT) || (gld != null && gld >= GLD_BID_PCT);

  if (spyPct <= -EQUITY_MOVE_PCT && (tlt != null || gld != null)) {
    return havenBid ? 'FLIGHT TO SAFETY' : 'ROTATION';
  }
  if (spyPct >= EQUITY_MOVE_PCT && tlt != null && tlt <= -TLT_BID_PCT) {
    return 'RISK ON';
  }

  /* MONEY FLOW — the only reading here that measures which side actually got
     filled. Everything above infers intent from price and volume; this weights
     where each of 21 sessions closed inside its own range by that session's
     volume. It is slower than the rules above, so it sits below them — but
     above the VIX fallback, because three weeks of accumulation is a better
     answer than today's volatility tick when nothing else has matched. */
  /* BOTH INDICES MUST AGREE. One index at an extreme is as often rotation as
     direction — money leaving the broad market for mega-cap tech reads as SPY
     distribution while QQQ accumulates, and calling that FLOW OUT would be
     wrong. Requiring agreement means the setup fires less often and means
     something when it does; a split reading falls through and both numbers
     stay visible in the tooltip, which is where the rotation shows. */
  /* LARGE ORDERS — today's size read. Webull buckets every print by order
     size and reports dollars in vs out; the large bucket is the one with a
     direct institutional claim, which is more than money flow can say. It
     sits above money flow because it is today's tape rather than three
     weeks of it, and it needs BOTH indices to agree for the same reason.
     Gated until 11:00 ET: it is a running total from the open. */
  const loSpy = opts?.spyLargeBuyShare;
  const loQqq = opts?.qqqLargeBuyShare;
  const loReady = opts?.largeOrdersReady ?? largeOrdersReady();
  if (loReady && loSpy != null && loQqq != null) {
    if (Math.min(loSpy, loQqq) >= LO_BUY) return 'LARGE BUYERS';
    if (Math.max(loSpy, loQqq) <= LO_SELL) return 'LARGE SELLERS';
  }

  const mfSpy = opts?.spyMoneyFlow;
  const mfQqq = opts?.qqqMoneyFlow;
  if (mfSpy != null && mfQqq != null) {
    if (Math.min(mfSpy, mfQqq) >= MF_ACCUM) return 'FLOW IN';
    if (Math.max(mfSpy, mfQqq) <= MF_DISTRIB) return 'FLOW OUT';
  } else if (mfSpy != null) {
    /* QQQ unavailable — fall back to the broad-market read alone. */
    if (mfSpy >= MF_ACCUM) return 'FLOW IN';
    if (mfSpy <= MF_DISTRIB) return 'FLOW OUT';
  }

  if (vixPct >= VIX_PRESSURE_PCT) return 'PRESSURE ON';
  if (vixPct <= -VIX_PRESSURE_PCT) return 'PRESSURE OFF';

  return 'CLEAR';
}

const BULL_SETUPS: Set<TapeDirSetup> = new Set([
  'BEAR TRAP', 'PRESSURE OFF', 'EXHAUSTION', 'ALGO BUY', 'ACCUMULATION', 'FLOW IN', 'RISK ON', 'LARGE BUYERS',
]);
const BEAR_SETUPS: Set<TapeDirSetup> = new Set([
  'CONFIRMED ↓', '1% DIVG', 'PRESSURE ON', 'HEDGING', 'ALGO SELL', 'DISTRIBUTION', 'FLOW OUT', 'FLIGHT TO SAFETY', 'LARGE SELLERS',
]);

export function tapeDirSignal(setup: TapeDirSetup): TapeDirSignal {
  if (BULL_SETUPS.has(setup)) return 'BULLS';
  if (BEAR_SETUPS.has(setup)) return 'BEARS';
  return 'NEUTRAL';
}

/* ---- Setup strength ------------------------------------------------------

   Every setup used to render identically, so CONFIRMED — three independent
   conditions agreeing — carried the same visual weight as PRESSURE ON, which
   is one VIX reading and the fallback branch at that. A reader could not tell
   a real signal from the default.

   STRONG    several independent conditions agree, or one is at an extreme.
   MODERATE  two conditions, or a single structural read.
   WEAK      one ordinary reading, including the fallback.                   */

export type TapeDirStrength = 'STRONG' | 'MODERATE' | 'WEAK';

const STRONG_SETUPS: Set<TapeDirSetup> = new Set([
  'CONFIRMED ↓',   // both indices through their previous-day lows, volatility confirming
  'FLIGHT TO SAFETY', // equities down and a haven bid — two asset classes agree
  'ALGO SELL',     // VIX 3%+ against a falling tape
  'ALGO BUY',      // VIX -3%+ against a rising tape
  '1% DIVG',       // index and volatility both up 1%+ — they should not agree
  'EXHAUSTION',    // index and volatility both down 1%+
]);

const MODERATE_SETUPS: Set<TapeDirSetup> = new Set([
  'BEAR TRAP',     // index broke its low, volatility declined to confirm
  'DISTRIBUTION',  // volume anomaly with a negative tape
  'ACCUMULATION',  // volume anomaly with a positive tape
  'HEDGING',       // term structure in backwardation
  'FLOW IN',       // 21 sessions of accumulation
  'FLOW OUT',      // 21 sessions of distribution
  'LARGE BUYERS',  // today's large-order dollars 60%+ on the buy side, both indices
  'LARGE SELLERS', // today's large-order dollars 60%+ on the sell side, both indices
  'RISK ON',       // equities up, money leaving the long end
  'ROTATION',      // equities down with no haven bid — contained, not systemic
]);

export function tapeDirStrength(setup: TapeDirSetup): TapeDirStrength {
  if (STRONG_SETUPS.has(setup)) return 'STRONG';
  if (MODERATE_SETUPS.has(setup)) return 'MODERATE';
  return 'WEAK';
}

/** Filled/empty pips, so strength reads at a glance without another word. */
export const tapeDirStrengthPips = (setup: TapeDirSetup): string => {
  const st = tapeDirStrength(setup);
  return st === 'STRONG' ? '●●●' : st === 'MODERATE' ? '●●○' : '●○○';
};

export const tapeDirCellTone = (s: TapeDirSignal): CellTone =>
  s === 'BULLS' ? 'green' : s === 'BEARS' ? 'red' : 'amber';

export function tapeDirCardStyle(s: TapeDirSignal): { bg: string; border: string } {
  if (s === 'BULLS') return { bg: 'bg-emerald-950/10', border: 'border-emerald-500/20' };
  if (s === 'BEARS') return { bg: 'bg-rose-950/10', border: 'border-rose-500/20' };
  return { bg: 'bg-[#161c2a]/60', border: 'border-white/10' };
}

export const tapeDirTextColor = (s: TapeDirSignal): string =>
  s === 'BULLS' ? 'text-emerald-400' : s === 'BEARS' ? 'text-rose-400' : 'text-slate-200';

export function tapeDirSetupBadge(setup: TapeDirSetup): string {
  if (BULL_SETUPS.has(setup)) return 'bg-emerald-500/10 text-emerald-400';
  if (BEAR_SETUPS.has(setup)) return 'bg-rose-500/10 text-rose-400';
  return 'bg-slate-500/10 text-slate-300';
}

/* ---- Market session ------------------------------------------------------

   Written out separately in Scorecard.tsx, /api/macro and /api/sectors. The
   three agreed, but only by coincidence. */
export type MarketSession = 'Pre-Market' | 'Open' | 'Post-Market' | 'Closed';

/* Half days (owner, 24 Dec 2026: "take notice of days like today"): after hours starts at 1 pm ET and ends at 5 pm. Orders sent as
   regular-hours ones then were refused by Webull. */
export function getMarketSession(now: Date = new Date()): MarketSession {
  const [h, m] = now.toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }).split(':').map(Number), t = h * 60 + m;
  if (!isTradingDay(now)) return 'Closed';
  const { close, postEnd } = closeMinutes(now);
  if (t >= 240 && t < 570) return 'Pre-Market';
  if (t >= 570 && t < close) return 'Open';
  if (t >= close && t < postEnd) return 'Post-Market';
  return 'Closed';
}

export function sessionTextColor(session: MarketSession): string {
  if (session === 'Open') return 'text-emerald-400';
  if (session === 'Pre-Market' || session === 'Post-Market') return 'text-amber-400';
  return 'text-slate-500';
}
