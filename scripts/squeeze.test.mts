/* scripts/squeeze.test.mts — the FLOAT tile's squeeze colour (lib/chart/squeeze). */
import { squeeze, fmtShares, type FloatInfo } from '../src/lib/chart/squeeze.ts';
import { eq, done } from './testkit.mts';

const F = (o: Partial<FloatInfo> = {}): FloatInfo => ({ float: 8e6, floatIsOutstanding: false, shortShares: null, daysToCover: null, shortDate: null, ...o });

eq('no float: no colour', squeeze(null, null).tone, null);
eq('small float alone: some', squeeze(F(), null).tone, 'some');
eq('small float + 25% short: high', squeeze(F({ shortShares: 2e6 }), null).tone, 'high');
eq('small float + 6 days to cover: high', squeeze(F({ daysToCover: 6 }), null).tone, 'high');
eq('big float, 16% short: some', squeeze(F({ float: 300e6, shortShares: 48e6 }), null).tone, 'some');
eq('big float, 30% short: still only some (needs a small float)', squeeze(F({ float: 300e6, shortShares: 90e6 }), null).tone, 'some');
eq('big float, nothing: plain', squeeze(F({ float: 300e6, shortShares: 3e6, daysToCover: 1 }), null).tone, null);
eq('the whole float traded today: high', squeeze(F({ float: 300e6 }), 310e6).tone, 'high');
eq('short % of float', squeeze(F({ shortShares: 2e6 }), null).shortPct, 25);
eq('rotation', squeeze(F(), 4e6).rotation, 0.5);
eq('why lists the reasons', squeeze(F({ shortShares: 2e6, daysToCover: 3.2 }), null).why.join(' · '), 'float under 20M · short 25% of float · 3.2 days to cover');
eq('4.2M', fmtShares(4.2e6), '4.2M');
eq('312M', fmtShares(312e6), '312M');
eq('1.4B', fmtShares(1.4e9), '1.4B');
eq('850K', fmtShares(850e3), '850K');
done('squeeze');
