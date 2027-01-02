/* lib/voice/fresh.ts — whether this page is older than the site. The build is Vercel's id for the version the page came from ('' when run locally: never old). */
let mine = '', old = false;
export const setBuild = (b: string) => { mine = b; old = false; };
export const sawBuild = (b: unknown) => { if (mine && typeof b === 'string' && b && b !== mine) old = true; };
export const isOld = () => old;
