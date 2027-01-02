// app/api/admin/baxtor/route.ts — "Sign in" in the Baxtor Mac app opens this in Chrome. Admin only. The owner presses a button and Chrome asks before it
// opens the app (lib/appSignIn). No KV.
import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';
import { appToken, goodPrint } from '@/lib/appSignIn';

export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  const s = await verifySession(req.cookies.get(SESSION_COOKIE)?.value), c = req.nextUrl.searchParams.get('c');
  if (!s?.isAdmin) return NextResponse.redirect(new URL('/login', req.nextUrl.origin));
  if (!goodPrint(c)) return NextResponse.json({ error: 'Open this from the Baxtor app.' }, { status: 400 });
  const url = `baxtor://signin?t=${encodeURIComponent(await appToken(s.email, c))}`;
  const html = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign in to Baxtor</title><body style="margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:20px;background:#070b14;color:#e7eaf3;font:16px/1.5 -apple-system,sans-serif;text-align:center"><h1 style="margin:0;font-size:28px">Sign in to Baxtor</h1><p style="margin:0;color:#8a94a8">This signs the Baxtor app on this Mac in as you. Press the button within 2 minutes.</p><a href="${url}" style="background:#8b7cf6;color:#fff;text-decoration:none;font-weight:600;padding:12px 28px;border-radius:10px">Open Baxtor</a></body></html>`;
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' } });
}
