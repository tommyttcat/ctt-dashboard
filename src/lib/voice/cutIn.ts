/* lib/voice/cutIn.ts — hearing the owner over Baxtor's own voice (owner, 2 Jan 2027: "needs to be listening while talking"). Pure.
 *
 * The microphone, often an iPad on the desk, also hears the Mac's speakers. What is playing is known, so how loudly it comes back is learned as he talks. Sound
 * well above that may be the owner: if it is far above, he stops at once; if it is close, his voice drops for a moment. Echo drops with it, a person does not.
 * One push is 0.1 s. */
export const DUCK = 0.12;
export type Cut = 'duck' | 'back' | 'cut' | null;
const LEARN = 10, SETTLE = 4, LOOK = 4;
export function cutIn() {
  let back: number | null = null, first: number[] = [], loud = 0, far = 0, step = 0, hits = 0, peak = 0, rest = 0;
  return {
    /** A new answer begins. What was learned about the room is kept. */
    reset: () => { loud = far = step = hits = peak = rest = 0; },
    /** `level`: the microphone. `played`: the loudest that left the speakers in the last 0.7 s, at full voice; 0 = nothing. `floor`: louder than the room. */
    push(level: number, played: number, floor: number): Cut {
      if (played < 0.004) {   // thinking, or a pause between words: only the room to beat
        if (step) { step = hits = peak = 0; return 'back'; }
        loud = level > floor ? loud + 1 : 0;
        return loud >= 3 ? 'cut' : null;
      }
      const ratio = level / played;
      if (back == null) { first.push(ratio); if (first.length < LEARN) return null; back = Math.max(...first); first = []; return null; }
      if (step) {
        step++; peak = Math.max(peak, step <= 3 ? ratio : 0);
        if (step <= SETTLE) return null;
        if (level > Math.max(floor, 2.5 * back * DUCK * played)) hits++;
        if (hits >= 2) { step = hits = peak = loud = far = 0; return 'cut'; }
        if (step < SETTLE + LOOK) return null;
        back = Math.max(back, Math.min(peak, back * 2)); step = hits = peak = loud = far = 0; rest = 10;
        return 'back';
      }
      if (rest) rest--;
      const echo = back * played;
      far = level > Math.max(floor * 1.5, 4 * echo) ? far + 1 : 0; loud = level > Math.max(floor, 1.6 * echo) ? loud + 1 : 0;
      if (far >= 3) { far = loud = 0; return 'cut'; }
      if (loud >= 2 && !far && !rest) { step = 1; peak = ratio; loud = 0; return 'duck'; }
      if (!loud) back += (ratio - back) * (ratio > back ? 0.2 : 0.01);
      return null;
    },
  };
}
