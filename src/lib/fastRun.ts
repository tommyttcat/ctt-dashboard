/* lib/fastRun.ts — the extra 5-minute runs of the day-trade scans (owner, 2 Dec 2026: Stocks in Play + Daily, EP9M, $Vol).
 *
 * vercel.json fires `?fast=1` between the normal 15-minute runs, 13:00-20:59 UTC, which covers 9:30-16:00 ET in both
 * seasons. Outside regular hours (or on a closed day) a fast run stops here, before any database or data-feed call.
 * The normal 15-minute runs are untouched. */

import { etParts } from '@/lib/etCron';
import { getMarketDay } from '@/lib/marketCalendar';

export const isFastRun = (request: Request): boolean => new URL(request.url).searchParams.get('fast') === '1';

/** Regular hours on a trading day (early closes end at 1 pm). */
export function inRegularHours(now: Date = new Date()): boolean {
  const day = getMarketDay(now);
  if (!day.isTradingDay) return false;
  const { hour, minute } = etParts(now), m = hour * 60 + minute;
  return m >= 570 && m < (day.status === 'early-close' ? 780 : 960);
}

/** True when this is a fast run that should do nothing. */
export const skipFastRun = (request: Request, now: Date = new Date()): boolean => isFastRun(request) && !inRegularHours(now);
