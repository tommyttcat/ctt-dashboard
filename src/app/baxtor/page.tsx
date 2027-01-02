/* /baxtor — the page inside the Baxtor Mac app (2 Jan 2027). Admin-only (middleware). */
import type { Metadata } from 'next';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Baxtor', icons: { icon: '/baxtor.svg', apple: '/baxtor-touch.png' } };
export { default } from '@/components/chart/BaxtorApp';
