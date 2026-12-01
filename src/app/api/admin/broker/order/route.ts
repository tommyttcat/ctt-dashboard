// POST /api/admin/broker/order { s, intent: 'buy' | 'sell' | 'flatten', qty } — the chart's trade hotkeys.
// Admin only, same-origin only. Reads the position and TradeStation's bid / ask, then sends one limit
// order (lib/broker/tradestation planOrder). Flatten cancels the symbol's working orders first.
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard, NO_STORE } from '@/lib/broker/guard';
import { tsEnv, position, quote, placeLimit, cancelOpen, planOrder, type Intent } from '@/lib/broker/tradestation';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const MAX_QTY = 100_000;

export async function POST(req: NextRequest) {
  const denied = await brokerGuard(req, true);
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { s?: string; intent?: string; qty?: number } | null;
  const s = String(b?.s ?? '').toUpperCase(), intent = b?.intent as Intent, qty = Math.floor(Number(b?.qty ?? 0));
  if (!TICKER.test(s) || !['buy', 'sell', 'flatten'].includes(intent)) return NextResponse.json({ error: 'order looks wrong' }, { status: 400, headers: NO_STORE });
  if (intent !== 'flatten' && !(qty > 0 && qty <= MAX_QTY)) return NextResponse.json({ error: 'quantity looks wrong' }, { status: 400, headers: NO_STORE });
  try {
    const cancelled = intent === 'flatten' ? await cancelOpen(s) : 0;
    const [pos, q] = await Promise.all([position(s), quote(s)]);
    const plan = planOrder(intent, pos.qty, qty, q);
    if (!plan) {
      const why = intent === 'flatten' ? (pos.qty === 0 ? `No ${s} position` : 'No quote to price the exit') : 'No bid / ask to price the order';
      return NextResponse.json({ ok: intent === 'flatten' && pos.qty === 0, env: tsEnv(), message: cancelled ? `${why} · cancelled ${cancelled} working order${cancelled > 1 ? 's' : ''}` : why }, { headers: NO_STORE });
    }
    const r = await placeLimit(s, plan.action, plan.qty, plan.limit);
    console.log('[broker/order]', tsEnv(), s, plan.action, plan.qty, plan.limit, r.id);
    return NextResponse.json({ ok: true, env: tsEnv(), id: r.id, plan, message: `${tsEnv() === 'sim' ? 'SIM · ' : ''}${plan.action} ${plan.qty} ${s} @ ${plan.limit.toFixed(plan.limit >= 1 ? 2 : 4)}${cancelled ? ` · cancelled ${cancelled}` : ''}` }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ ok: false, env: tsEnv(), error: (e as Error).message }, { status: 502, headers: NO_STORE });
  }
}
