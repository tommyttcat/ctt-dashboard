/* lib/voice/aloud.ts — Baxtor speaking first, in the computer's own voice (owner, 2 Jan 2027). Nothing here leaves the computer. Words are pure; `speak` is the browser's. */
import type { AlertHit } from '@/components/chart/AlertToasts';

const spell = (t: string) => t.split('').join(' ');
export const alertWords = (h: Pick<AlertHit, 's' | 'note' | 'dir' | 'price'>) => (h.note ? `${spell(h.s)}. ${h.note}` : `${spell(h.s)} is ${h.dir === 'above' ? 'up' : 'down'} to ${h.price}`);
export const flipWords = (s: string, to: 'buyers' | 'sellers') => `${spell(s)}. ${to === 'buyers' ? 'Buyers' : 'Sellers'} now in control`;
export const newsWords = (s: string, title: string) => `News on ${spell(s)}. ${title.slice(0, 140)}`;
export interface AloudEvent { event: string; impact?: string | null; dayKey: string; minutes: number | null }
/** Big events starting in the next five minutes. */
export const dueSoon = (ev: AloudEvent[], today: string, nowMin: number) => ev.filter(e => e.impact === 'High' && e.dayKey === today && e.minutes != null && e.minutes - nowMin > 0 && e.minutes - nowMin <= 5);
/** The computer's voice nearest to Baxtor's accent. null: whatever the computer uses. */
export function nearestVoice<V extends { lang: string; name: string; localService: boolean }>(all: V[], accent: string): V | null {
  const own = all.filter(v => v.localService && v.lang.replace('_', '-') === accent);
  return own.find(v => /premium|enhanced/i.test(v.name)) ?? own.find(v => /daniel|arthur|oliver/i.test(v.name)) ?? own[0] ?? null;
}
export function speak(text: string, accent = 'en-GB') { const u = new SpeechSynthesisUtterance(text), v = nearestVoice(window.speechSynthesis.getVoices(), accent); u.rate = 1.05; if (v) u.voice = v; window.speechSynthesis.speak(u); }
export const hush = () => window.speechSynthesis?.cancel();
