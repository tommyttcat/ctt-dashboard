/* lib/chart/gex.ts — dealer gamma exposure from an option chain (owner, 4 Dec 2026: "and gamma exposure?", shown as a
 * TapeDeck toolbar tab).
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
  callWall: number | null;     // strike with the most call gamma
  putWall: number | null;      // strike with the most put gamma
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

/* Which contracts to price, given Webull's 20-per-call snapshot limit: strikes within ±band of spot, whole expirations
 * nearest first, until `cap` contracts. An expiration that would pass the cap is left out whole, so every counted
 * expiration is complete. Expiring-today contracts that no longer trade are dropped by the caller. */
export function pickContracts<T extends { strike: number; exp: string }>(all: T[], spot: number, band = 0.07, cap = 600): T[] {
  const near = all.filter(c => Math.abs(c.strike / spot - 1) <= band);
  const byExp = new Map<string, T[]>();
  for (const c of near) (byExp.get(c.exp) ?? byExp.set(c.exp, []).get(c.exp)!).push(c);
  const out: T[] = [];
  for (const exp of [...byExp.keys()].sort()) {
    const list = byExp.get(exp)!;
    if (out.length + list.length > cap) { if (!out.length) out.push(...list.slice(0, cap)); break; }
    out.push(...list);
  }
  return out;
}
