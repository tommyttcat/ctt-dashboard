/* lib/voice/eye.ts — lets Baxtor see the screen (owner, 2 Jan 2027, told it can include positions and account size and that Google's free tier may keep it:
 * "yeah thats fine"). Off until the owner presses the button and picks what to share in Chrome's own window; off again on refresh. One picture goes with
 * each question, and nothing between questions. */
export interface Eye { shot: () => string | null; stop: () => void }
const WIDE = 1600;
export async function openEye(onEnd: () => void): Promise<Eye> {
  const st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false, preferCurrentTab: true } as DisplayMediaStreamOptions), track = st.getVideoTracks()[0];
  const v = document.createElement('video'), c = document.createElement('canvas');
  v.muted = true; v.srcObject = st; await v.play().catch(() => undefined);
  const stop = () => { st.getTracks().forEach(t => t.stop()); v.srcObject = null; };
  track.onended = () => { stop(); onEnd(); };   // Chrome's own "Stop sharing"
  return { stop, shot: () => {
    if (track.readyState !== 'live' || !v.videoWidth) return null;
    const k = Math.min(1, WIDE / v.videoWidth);
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7).split(',')[1] || null;
  } };
}
