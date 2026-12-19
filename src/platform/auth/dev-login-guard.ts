/**
 * Dev-only login guard (contract §6). Enabled ONLY when NODE_ENV !== "production" AND
 * DEV_LOGIN === "1". `process.env.NODE_ENV` is inlined by Next at build time, so in a
 * production build `devLoginEnabled()` short-circuits on the literal `"production"` and the
 * dev path is dead code; the runtime check is the second line of defence.
 */
export function isDevLoginEnabled(env: { NODE_ENV?: string; DEV_LOGIN?: string }): boolean {
  if (env.NODE_ENV === "production") return false;
  return env.DEV_LOGIN === "1" || env.DEV_LOGIN === "true";
}

export function devLoginEnabled(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return isDevLoginEnabled({ NODE_ENV: process.env.NODE_ENV, DEV_LOGIN: process.env.DEV_LOGIN });
}
