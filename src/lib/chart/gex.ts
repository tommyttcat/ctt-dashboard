/* lib/chart/gex.ts — dealer gamma exposure from an option chain (owner, 4 Dec 2026: "and gamma exposure?"; back
 * 23 Dec 2026 on TradeStation's live chain, drawn as three lines).
 *
 * The usual public model, the same guess SpotGamma and others make: dealers are LONG the calls people buy and SHORT the
 * puts. So each call adds gamma and each put takes it away:
 *
 *   GEX of one contract = ± gamma × open interest × 100 shares × spot² × 1%     (dollars of stock dealers trade per 1% move)
 *
 * Positive total: dealers sell rallies and buy dips, which damps moves. Negative: they chase, which widens them.
 * The flip is the price where the total would cross zero, worked out by moving spot and recomputing every contract's
 * Black-Scholes gamma from its implied volatility. Walls are the strikes with the most call / put gamma.
 *
 * Nobody outside the dealers knows who is really long or short, so the sign is an assumption, not a measurement. */

export type GexContract = { strike: number; call: boolean; exp: string; oi: number; gamma: number; iv: number };
export type GexResult = {
  spot: number;
  net: number;                 // $ per 1% move; + dampens, − amplifies
  flip: number | null;         // price where the net would turn the other way (nearest to spot), null when none in ±15%
  callWall: number | null;     // strike at or over the price with the most call gamma
  putWall: number | null;      // strike at or under the price with the most put gamma
  through: string | null;      // last expiration counted
  n: number;                   // contracts counted
};

const R = 0.04;
const SQRT2PI = Math.sqrt(2 * Math.PI);

/* Years from `now` to 4 pm New York on the expiry date (21:00 UTC; an hour off in summer does not matter here), never
 * under one hour so a same-day option keeps a finite gamma. */
export function yearsTo(exp: string, now: number): number {
  const t = (Date.parse(`${exp}T21:00:00Z`) - now) / (365 * 86_400_000);
  return Math.max(t, 1 / (365 * 24));
}

export function bsGamma(s: number, k: number, t: number, iv: number): number {
  if (!(s > 0 && k > 0 && t > 0 && iv > 0)) return 0;
  const v = iv * Math.sqrt(t);
  const d1 = (Math.log(s / k) + (R + iv * iv / 2) * t) / v;
  return Math.exp(-d1 * d1 / 2) / SQRT2PI / (s * v);
}

const one = (c: GexContract, g: number, s: number) => (c.call ? 1 : -1) * g * c.oi * 100 * s * s * 0.01;

export function computeGex(chain: GexContract[], spot: number, now: number): GexResult {
  const live = chain.filter(c => c.oi > 0 && c.strike > 0);
  let net = 0;
  const calls = new Map<number, number>(), puts = new Map<number, number>();
  for (const c of live) {
    const g = c.gamma > 0 ? c.gamma : bsGamma(spot, c.strike, yearsTo(c.exp, now), c.iv);
    const v = one(c, g, spot);
    net += v;
    if (c.call ? c.strike < spot : c.strike > spot) continue;   // a wall is ahead of price: a ceiling over it, a floor under it
    const m = c.call ? calls : puts;
    m.set(c.strike, (m.get(c.strike) ?? 0) + Math.abs(v));
  }
  const top = (m: Map<number, number>) => { let k: number | null = null, best = 0; for (const [s, v] of m) if (v > best) { best = v; k = s; } return k; };

  // Total at a made-up spot, every gamma recomputed from its IV.
  const withIv = live.filter(c => c.iv > 0).map(c => ({ c, t: yearsTo(c.exp, now) }));
  const at = (x: number) => withIv.reduce((sum, { c, t }) => sum + one(c, bsGamma(x, c.strike, t, c.iv), x), 0);
  let flip: number | null = null;
  if (withIv.length) {
    const steps = 120, lo = spot * 0.85, step = (spot * 0.3) / steps;
    let px = lo, pv = at(px);
    for (let i = 1; i <= steps; i++) {
      const x = lo + i * step, v = at(x);
      if ((pv < 0 && v >= 0) || (pv > 0 && v <= 0)) {
        const cross = px + (x - px) * (pv / (pv - v));
        if (flip == null || Math.abs(cross - spot) < Math.abs(flip - spot)) flip = cross;
      }
      px = x; pv = v;
    }
  }
  const exps = live.map(c => c.exp).sort();
  return { spot, net, flip, callWall: top(calls), putWall: top(puts), through: exps.length ? exps[exps.length - 1] : null, n: live.length };
}

/** A wall keeps its name until the price is clearly past its strike: 0.1%, at least 2 cents (owner, 23 Dec 2026: QQQ 2 cents over 675 turned
 *  the Call Wall into the Put Wall). Until then both walls stay as they were. The 0.1% is a guess, untested. */
export const WALL_WAIT = 0.001;
export type Walls = Pick<GexResult, 'spot' | 'callWall' | 'putWall'> & { at?: number; turned?: { k: number; up: boolean; day: string } | null };
const nyDay = (at = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(at);
export function holdWalls<T extends Walls>(was: T | null | undefined, now: T): T {
  if (!was) return now;
  const { callWall: c, putWall: p } = was, held = (k: number | null, over: number) => k != null && over > 0 && over <= Math.max(k * WALL_WAIT, 0.02) + 1e-9;
  const next: T = held(c, now.spot - (c ?? 0)) || held(p, (p ?? 0) - now.spot) ? { ...now, callWall: c, putWall: p } : now, day = nyDay(now.at), old = was.turned;
  /* A wall that switched is coloured by the way price went through it (owner, 23 Dec 2026): Call Wall → Put Wall = up, Put Wall → Call Wall
     = down. For the rest of the day, while that strike keeps its new name. */
  const turned = c != null && c !== p && next.putWall === c ? { k: c, up: true, day } : p != null && p !== c && next.callWall === p ? { k: p, up: false, day }
    : old && old.day === day && (old.up ? next.putWall : next.callWall) === old.k ? old : null;
  return turned || old ? { ...next, turned } : next;
}

/** Expirations to read: the next 4, then the next monthly one (third Friday) and the Friday after those 4, where open interest piles up. */
export function pickExpiries(rows: unknown, today: string): string[] {
  const days = [...new Set((Array.isArray(rows) ? rows : []).map(r => String((r as { Date?: unknown })?.Date ?? '').slice(0, 10)).filter(d => /^\d{4}-\d\d-\d\d$/.test(d) && d >= today))].sort();
  const near = days.slice(0, 4), rest = days.slice(4), dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay(), dom = (d: string) => Number(d.slice(8));
  const month = rest.find(d => dow(d) === 5 && dom(d) >= 15 && dom(d) <= 21), week = rest.find(d => dow(d) === 5 && d !== month);
  return [...near, ...[week, month].filter((d): d is string => !!d)].sort();
}
