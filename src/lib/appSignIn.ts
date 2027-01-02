/* lib/appSignIn.ts — signs the owner's Baxtor Mac app in from the browser they are already signed in to. The app makes a secret, opens api/admin/baxtor
 * with only its fingerprint, and gets back a 2-minute token that works solely with that secret, so a token seen by anything else is useless. */
import { signToken, verifyToken } from './auth';
const LIFE = 2 * 60_000;
export const goodPrint = (c: string | null): c is string => !!c && /^[a-f0-9]{64}$/.test(c);
export async function fingerprint(secret: string): Promise<string> { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))].map(b => b.toString(16).padStart(2, '0')).join(''); }
export const appToken = (email: string, c: string, now = Date.now()) => signToken({ purpose: 'baxtor-app', email, c, exp: now + LIFE });
export async function appEmail(token: string, secret: string): Promise<string | null> {
  const p = await verifyToken<{ purpose?: string; email?: string; c?: string }>(token);
  return p?.purpose === 'baxtor-app' && p.email && secret.length >= 32 && p.c === (await fingerprint(secret)) ? p.email : null;
}
