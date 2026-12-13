/**
 * Accumulation · Manipulation · Distribution (owner, 13 Dec 2026 — the ICT "AMD" idea on a stock day). UNTESTED: the
 * textbook rules turned into code, for the owner to judge on their own charts.
 *
 *   A  the pre-market range (4:00–9:29 ET): the box.
 *   M  in regular hours, price pokes past the box by more than `pokeAtr` × daily ATR(14) and closes back inside within
 *      `backBars` bars: the stop run / false break. Only the day's first M counts. Marked on the bar that made the extreme.
 *   D  after an M, the first close beyond the OTHER side of the box: the real move.
 *
 * Bars are minute bars with `t` in ms; `clock` turns ms into the ET date and minutes after midnight.
 */
export interface AmdBar { t: number; o: number; h: number; l: number; c: number }
export interface AmdMark { t: number; p: number; side: 'up' | 'down'; tip: string }
export interface AmdDay { date: string; hi: number; lo: number; t1: number; t2: number; m: AmdMark | null; d: AmdMark | null }
export interface AmdOpts { pokeAtr: number; backBars: number; minPmBars: number }
export const AMD_DEFAULTS: AmdOpts = { pokeAtr: 0.1, backBars: 3, minPmBars: 5 };

const PM_START = 240, RTH_START = 570, RTH_END = 960;

/** Daily ATR(14) from the daily bars before `date` (simple average of true ranges). */
function atrBefore(daily: AmdBar[], date: string, clock: (ms: number) => { date: string }): number | null {
  const prior = daily.filter(b => clock(b.t).date < date);
  if (prior.length < 2) return null;
  const tr: number[] = [];
  for (let i = Math.max(1, prior.length - 14); i < prior.length; i++) {
    const b = prior[i], pc = prior[i - 1].c;
    tr.push(Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc)));
  }
  return tr.length ? tr.reduce((a, b) => a + b, 0) / tr.length : null;
}

export function amdDays(bars: AmdBar[], daily: AmdBar[], clock: (ms: number) => { date: string; mins: number }, opts: AmdOpts = AMD_DEFAULTS): AmdDay[] {
  const byDay = new Map<string, { pm: AmdBar[]; rth: AmdBar[] }>();
  for (const b of bars) {
    const k = clock(b.t);
    if (k.mins < PM_START || k.mins >= RTH_END) continue;
    let d = byDay.get(k.date);
    if (!d) { d = { pm: [], rth: [] }; byDay.set(k.date, d); }
    (k.mins < RTH_START ? d.pm : d.rth).push(b);
  }
  const out: AmdDay[] = [];
  for (const [date, { pm, rth }] of byDay) {
    if (pm.length < opts.minPmBars) continue;
    const hi = Math.max(...pm.map(b => b.h)), lo = Math.min(...pm.map(b => b.l));
    const atr = atrBefore(daily, date, clock);
    const thr = atr != null ? opts.pokeAtr * atr : (hi + lo) / 2 * 0.001;
    const day: AmdDay = { date, hi, lo, t1: pm[0].t, t2: pm[pm.length - 1].t, m: null, d: null };
    let mAt = -1;
    for (let i = 0; i < rth.length && mAt < 0; i++) {
      const prevC = i > 0 ? rth[i - 1].c : pm[pm.length - 1].c;
      for (const side of ['up', 'down'] as const) {
        const poked = side === 'up' ? rth[i].h > hi + thr && prevC <= hi : rth[i].l < lo - thr && prevC >= lo;
        if (!poked) continue;
        let ext = i;
        for (let j = i; j < Math.min(rth.length, i + opts.backBars); j++) {
          if (side === 'up' ? rth[j].h > rth[ext].h : rth[j].l < rth[ext].l) ext = j;
          if (side === 'up' ? rth[j].c <= hi : rth[j].c >= lo) {
            const p = side === 'up' ? rth[ext].h : rth[ext].l;
            day.m = { t: rth[ext].t, p, side, tip: `M — manipulation: ran ${side === 'up' ? 'above' : 'below'} the pre-market range (${side === 'up' ? hi.toFixed(2) : lo.toFixed(2)}) to ${p.toFixed(2)} and closed back inside within ${j - i + 1} bar${j > i ? 's' : ''}\nThe stop run before the real move, if the textbook is right · untested` };
            mAt = j;
            break;
          }
        }
        if (mAt >= 0) break;
      }
    }
    if (day.m) {
      for (let k = mAt + 1; k < rth.length; k++) {
        const down = day.m.side === 'up';
        if (down ? rth[k].c < lo : rth[k].c > hi) {
          day.d = { t: rth[k].t, p: down ? rth[k].h : rth[k].l, side: down ? 'down' : 'up', tip: `D — distribution: closed ${down ? 'below' : 'above'} the other side of the pre-market range (${down ? lo.toFixed(2) : hi.toFixed(2)}) after the M\nThe real move, if the textbook is right · untested` };
          break;
        }
      }
    }
    out.push(day);
  }
  return out;
}
