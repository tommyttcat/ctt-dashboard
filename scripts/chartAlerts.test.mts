/* scripts/chartAlerts.test.mts — the chart's price alerts fire on screen (lib/chart/alertWatch) and move / fire on the server
 * (lib/chart/drawings): a hit is taken once, and only the first screen to report it wins, so it is never emailed as well. */

import { alertHit, moveAlertIn, fireAlertIn, dueAlerts, type AlertStore, type PriceAlert } from '../src/lib/chart/drawings.ts';
import { hitsFor, offChart } from '../src/lib/chart/alertWatch.ts';
import { eq, done } from './testkit.mts';

const same = (label: string, got: unknown, want: unknown) => eq(label, JSON.stringify(got), JSON.stringify(want));

const A = (o: Partial<PriceAlert> = {}): PriceAlert => ({ id: 'a1', s: 'SOXL', price: 50, dir: 'above', email: 'x@y', createdAt: '2026-12-10T15:00:00Z', ...o });

eq('above: at the price hits', alertHit(A(), 50), true);
eq('above: under it waits', alertHit(A(), 49.99), false);
eq('below: at or under hits', alertHit(A({ dir: 'below' }), 50), true);
eq('below: over it waits', alertHit(A({ dir: 'below' }), 50.01), false);
eq('no price never hits', alertHit(A(), 0), false);
eq('the cron still agrees', dueAlerts([A()], { SOXL: 51 }).due.length, 1);

{
  const al = [A(), A({ id: 'a2', price: 52 }), A({ id: 'a3', s: 'SOXS', price: 10 })];
  same('only that ticker, only the ones reached', hitsFor(al, 'SOXL', 51, new Set()).map(a => a.id), ['a1']);
  same('one already fired here is left out', hitsFor(al, 'SOXL', 53, new Set(['a1'])).map(a => a.id), ['a2']);
  eq('a bad price hits nothing', hitsFor(al, 'SOXL', NaN, new Set()).length, 0);
  const seen = new Map([['SOXL', 10_000]]);
  same('a charted ticker is not asked for', offChart(al, seen, 11_000), ['SOXS']);
  same('one the chart stopped pricing is asked for again', offChart(al, seen, 14_000), ['SOXL', 'SOXS']);
}

{
  const st: AlertStore = { alerts: [A(), A({ id: 'a2', price: 52 })], fired: [] };
  const m = moveAlertIn(st, 'a1', 45.123456, 48);
  eq('moved: new price, rounded', m?.alerts[0].price, 45.1235);
  eq('moved under the price: now points down', m?.alerts[0].dir, 'below');
  eq('the other alert untouched', m?.alerts[1].price, 52);
  eq('moving a gone alert says so', moveAlertIn(st, 'zz', 40, 48), null);
  const f = fireAlertIn(st, 'a1', 50.02, '2026-12-10T15:31:00Z');
  eq('fired: first screen wins', f.won, true);
  same('fired: off the live list', f.store.alerts.map(a => a.id), ['a2']);
  same('fired: on the fired list with its price', [f.store.fired[0].id, f.store.fired[0].at], ['a1', 50.02]);
  const again = fireAlertIn(f.store, 'a1', 50.05, '2026-12-10T15:31:02Z');
  eq('a second screen does not win', again.won, false);
  eq('and lists it only once', again.store.fired.length, 1);
}

done('chartAlerts');
