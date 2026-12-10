'use client';
/* components/chart/useFloat.ts — a stock's float + short interest (api/admin/chart/float, browser-cached a day) for the FLOAT tile on
 * the big chart and the Float line on the phone (owner, 10 Dec 2026). `skip`: a breadth or crypto symbol, nothing to fetch. */

import { useEffect, useState } from 'react';
import type { FloatInfo } from '@/lib/chart/squeeze';

const SAMPLE: FloatInfo = { float: 8.2e6, floatIsOutstanding: false, shortShares: 2.1e6, daysToCover: 4.1, shortDate: '2026-11-28' };

export function useFloat(sym: string, fixture: boolean, skip = false): FloatInfo | null {
  const [got, setGot] = useState<(FloatInfo & { s: string }) | null>(null);
  const off = fixture || skip || !sym || /^(BTC|ETH)/.test(sym);
  useEffect(() => {
    if (off) return;
    let stale = false;
    fetch(`/api/admin/chart/float?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stale) setGot(j && !j.error ? { s: sym, float: j.float ?? null, floatIsOutstanding: !!j.floatIsOutstanding, shortShares: j.shortShares ?? null, daysToCover: j.daysToCover ?? null, shortDate: j.shortDate ?? null } : null); }).catch(() => {});
    return () => { stale = true; };
  }, [sym, off]);
  if (fixture) return SAMPLE;
  return !off && got && got.s === sym ? got : null;
}
