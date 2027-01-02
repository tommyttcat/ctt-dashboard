/* lib/voice/aloud.ts — alerts read out by the computer's own voice (owner, 2 Jan 2027). Nothing here leaves the computer. Words are pure; `speak` is the browser's. */
import type { AlertHit } from '@/components/chart/AlertToasts';

const spell = (t: string) => t.split('').join(' ');
export const alertWords = (h: Pick<AlertHit, 's' | 'note' | 'dir' | 'price'>) => (h.note ? `${spell(h.s)}. ${h.note}` : `${spell(h.s)} is ${h.dir === 'above' ? 'up' : 'down'} to ${h.price}`);
export interface AloudEvent { event: string; impact?: string | null; dayKey: string; minutes: number | null }
/** Big events starting in the next five minutes. */
export const dueSoon = (ev: AloudEvent[], today: string, nowMin: number) => ev.filter(e => e.impact === 'High' && e.dayKey === today && e.minutes != null && e.minutes - nowMin > 0 && e.minutes - nowMin <= 5);
export function speak(text: string) { const u = new SpeechSynthesisUtterance(text); u.rate = 1.05; window.speechSynthesis.speak(u); }
export const hush = () => window.speechSynthesis?.cancel();
