/* scripts/gappers.test.mts — the Trading Desk's Gappers list (lib/gappers). */
import { GAP_SHOW, finishGaps, gapsOf, preGaps } from '../src/lib/gappers.ts';
import { done, eq, ok } from './testkit.mts';

const q = (sym: string, open: number, price: number, o: object = {}) => ({ sym, open, price, prevClose: 100, high: Math.max(open, price), low: Math.min(open, price), volume: 1e6, ...o });
const g = gapsOf([q('UPP', 110, 120), q('FADE', 106, 99), q('DWN', 90, 85), q('BACK', 95, 101), q('FLAT', 103, 130), q('THIN', 110, 110, { volume: 1000 }), q('CHEAP', 2.2, 2.2, { prevClose: 2, volume: 9e6 }), q('ABCDW', 120, 120), q('NEW', 50, 50, { prevClose: 0 }), q('NOOPEN', 0, 120)]);
eq('measured from the open, biggest first, up then down', g.map(x => x.t).join(), 'UPP,FADE,DWN,BACK');
eq('gap and change now are separate', `${g[0].gap} ${g[0].pct}`, '10 20'); eq('filled when it trades back to the prior close', g.map(x => x.filled).join(), 'false,true,false,true');
const p = preGaps([{ symbol: 'A', price: 11, preClose: 10, volume: 1e5 }, { symbol: 'A', price: 11, preClose: 10, volume: 1e5 }, { symbol: 'B', price: 9, preClose: 10, volume: 1e5 }, { symbol: 'C', price: 12, preClose: 10, volume: 100 }, { symbol: 'D', price: 10.1, preClose: 10, volume: 1e6 }]);
eq('premarket: once each, real volume, 4% or more', p.map(x => `${x.t}${x.gap}`).join(), 'A10,B-10');
const o = { at: 1, pre: false, fund: (t: string) => t === 'UPP', rvol: () => 2, why: (t: string) => (t === 'DWN' ? { text: 'Cut', url: null } : null) }, f = finishGaps(g, o);
eq('no funds', f.up.map(x => x.t).join(), 'FADE'); eq('the reason, or none', f.down.map(x => x.why).join(), 'Cut,'); eq('no RVOL before the open', finishGaps(g, { ...o, pre: true }).down[0].rvol, null);
const many = gapsOf(Array.from({ length: 60 }, (_, i) => q(`T${i}`, 110 + i, 120))); ok('a full day stays small', JSON.stringify(gapsOf([...Array.from({ length: 60 }, (_, i) => q(`T${i}`, 110 + i, 120)), ...Array.from({ length: 60 }, (_, i) => q(`D${i}`, 90 - i, 80))])).length < 4000); eq('ten a side', finishGaps(many, o).up.length, GAP_SHOW);
done('gappers');
