/* /tapedeck — TapeDeck (named by the owner, 2 Dec 2026). Admin-only (middleware). One link for every device: a phone goes to the
   phone app, an iPad or computer gets the big chart. /tapedeck?full=1 forces the big chart on a phone. */
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import CttChart from '@/components/chart/CttChart';

export const dynamic = 'force-dynamic';
/* iPad: no page zoom; a pinch zooms the chart (owner, 21 Dec 2026). CttChart also stops Safari's gesture zoom. */
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false };
export const metadata: Metadata = { title: 'TapeDeck', manifest: '/manifest-tapedeck.json', appleWebApp: { capable: true, title: 'TapeDeck', statusBarStyle: 'black' } };

export default async function TapeDeck({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams, ua = (await headers()).get('user-agent') ?? '';
  if (q.full !== '1' && /iPhone|iPod|Android.+Mobile/i.test(ua)) {
    const s = typeof q.s === 'string' ? `?s=${encodeURIComponent(q.s)}` : '';
    redirect(`/tapedeck/phone${s}`);
  }
  return <CttChart />;
}
