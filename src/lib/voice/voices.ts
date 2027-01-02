/* lib/voice/voices.ts — the voices Baxtor can speak with (owner, 2 Jan 2027: "can we find another voice"). Google's 30 studio voices and its own one-word
 * descriptions; the accent is set apart. The choice is kept on this computer; the server builds it into the pass, and only from this list. */
export const VOICES = {
  Charon: 'informative', Achernar: 'soft', Achird: 'friendly', Algenib: 'gravelly', Algieba: 'smooth', Alnilam: 'firm', Aoede: 'breezy', Autonoe: 'bright', Callirrhoe: 'easy-going', Despina: 'smooth',
  Enceladus: 'breathy', Erinome: 'clear', Fenrir: 'excitable', Gacrux: 'mature', Iapetus: 'clear', Kore: 'firm', Laomedeia: 'upbeat', Leda: 'youthful', Orus: 'firm', Puck: 'upbeat',
  Pulcherrima: 'forward', Rasalgethi: 'informative', Sadachbia: 'lively', Sadaltager: 'knowledgeable', Schedar: 'even', Sulafat: 'warm', Umbriel: 'easy-going', Vindemiatrix: 'gentle', Zephyr: 'bright', Zubenelgenubi: 'casual',
} as const;
export const ACCENTS = { 'en-GB': 'British', 'en-US': 'American', 'en-AU': 'Australian', 'en-IN': 'Indian' } as const;
export type VoiceName = keyof typeof VOICES;
export type Accent = keyof typeof ACCENTS;
export interface VoicePick { voice: VoiceName; accent: Accent }
/** Anything not on the lists becomes the voice Baxtor started with. */
export function pickOf(v: unknown): VoicePick {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, has = (l: object, k: unknown) => typeof k === 'string' && Object.hasOwn(l, k);
  return { voice: has(VOICES, o.voice) ? (o.voice as VoiceName) : 'Charon', accent: has(ACCENTS, o.accent) ? (o.accent as Accent) : 'en-GB' };
}
const KEY = 'baxtor_voice_v1';
export const savedVoice = (): VoicePick => { try { return pickOf(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return pickOf(null); } };
export const saveVoice = (p: VoicePick) => localStorage.setItem(KEY, JSON.stringify(p));
