// app/api/admin/chart/alerts/check/route.ts — fires the CTT chart's price alerts (cron).
//
// Vercel cron every 5 minutes across 13-21 UTC on weekdays; gated here to 9:30-16:00 ET on
// trading days (a ranged job, so the UTC window covers EDT and EST and the gate does the rest —
// see lib/etCron). Outside the window it returns before any KV call.
//
// Per run: 1 KV read; when alerts exist, 1 Webull snapshot call (≤100 symbols, last price) and,
// only when one fires, 1 KV write + one email per alert. Flat in subscribers.
//
// Weakness: it compares the LAST price every 5 minutes, so a spike through a level that reverses
// inside one interval is missed. Regular hours only.

import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { Resend } from 'resend';
import { authorized } from '@/lib/apiAuth';
import { etParts } from '@/lib/etCron';
import { isTradingDay } from '@/lib/marketCalendar';
import { webullConfigured, webullSnapshot } from '@/lib/webull';
import { ALERTS_KEY, dueAlerts, type AlertStore, type FiredAlert } from '@/lib/chart/drawings';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { hour, minute, hhmm } = etParts();
  const mins = hour * 60 + minute;
  if (!isTradingDay(new Date()) || mins < 9 * 60 + 30 || mins > 16 * 60) {
    return NextResponse.json({ success: true, skipped: 'outside market hours', etNow: hhmm });
  }

  const store = (await kv.get<AlertStore>(ALERTS_KEY)) ?? { alerts: [], fired: [] };
  if (!store.alerts.length) return NextResponse.json({ success: true, etNow: hhmm, alerts: 0 });
  if (!webullConfigured()) return NextResponse.json({ success: false, error: 'no price feed' }, { status: 500 });

  const syms = [...new Set(store.alerts.map(a => a.s))].slice(0, 100);
  const snaps = await webullSnapshot(syms, 'US_STOCK');
  const prices: Record<string, number> = {};
  for (const q of snaps) if (q.price > 0) prices[q.symbol] = q.price;
  const { due } = dueAlerts(store.alerts, prices);
  if (!due.length) return NextResponse.json({ success: true, etNow: hhmm, alerts: store.alerts.length, priced: Object.keys(prices).length, fired: 0 });

  const now = new Date().toISOString();
  const fired: FiredAlert[] = due.map(a => ({ ...a, firedAt: now, at: prices[a.s] }));
  const dueIds = new Set(due.map(a => a.id));
  await kv.set(ALERTS_KEY, { alerts: store.alerts.filter(a => !dueIds.has(a.id)), fired: [...fired, ...store.fired].slice(0, 20) });

  const apiKey = process.env.RESEND_API_KEY || '';
  let sent = 0;
  const errors: string[] = [];
  if (apiKey) {
    const resend = new Resend(apiKey);
    for (const f of fired) {
      const word = f.dir === 'above' ? 'up through' : 'down through';
      const r = await resend.emails.send({
        from: 'CTT <noreply@confluencetradingtools.com>',
        to: f.email,
        subject: `${f.s} ${word} ${f.price} (now ${f.at})`,
        html: `<p style="font-family:sans-serif;font-size:14px"><b>${f.s}</b> traded ${word} your chart alert at <b>${f.price}</b>. Last price ${f.at} at ${hhmm} ET.</p>`
          + `<p style="font-family:sans-serif;font-size:13px"><a href="https://app.confluencetradingtools.com/admin/chart?s=${encodeURIComponent(f.s)}">Open the chart</a></p>`,
      }).catch(e => ({ error: e }));
      if ((r as { error?: unknown }).error) errors.push(String((r as { error?: { message?: string } }).error?.message ?? 'send failed'));
      else sent++;
    }
  } else errors.push('RESEND_API_KEY not configured');
  if (errors.length) console.error('[chart alerts] email', errors.join(' | '));

  return NextResponse.json({ success: errors.length === 0, etNow: hhmm, fired: fired.length, sent, errors });
}
