/* lib/chart/build.ts — which version of the site this is (server only): Vercel's id for the deployment; '' when run locally. */
export const buildId = (): string => process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || '';
