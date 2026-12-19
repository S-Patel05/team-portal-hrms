import "server-only";

/**
 * Fixed-window in-memory rate limits for connected browsers (single VPS process, like the share
 * links; the reverse proxy adds a coarse global limit in production). Keys are client IPs (the
 * token endpoint, failed authentication) or grant ids (API calls).
 */
type Bucket = { count: number; resetAt: number };
type G = typeof globalThis & { __kwExtRate?: Map<string, Bucket> };
const g = globalThis as G;
const buckets: Map<string, Bucket> = (g.__kwExtRate ??= new Map());

export const EXT_LIMITS = {
  /** Code exchanges and refreshes per client IP. */
  tokenIp: { max: 60, windowMs: 10 * 60_000 },
  /** Refreshes per connection: an access token lasts 15 minutes, so a healthy client needs ~4 an hour. */
  refreshGrant: { max: 30, windowMs: 60 * 60_000 },
  /** Requests with an unknown, expired or revoked token per client IP. */
  badTokenIp: { max: 60, windowMs: 60_000 },
  /** Reads per connection. */
  readGrant: { max: 240, windowMs: 60_000 },
  /** Writes per connection. */
  writeGrant: { max: 60, windowMs: 60_000 },
  /** Connect codes per person (the Connect page). */
  connectEmployee: { max: 10, windowMs: 10 * 60_000 },
} as const;

export type ExtLimit = keyof typeof EXT_LIMITS;

/**
 * Count one hit; returns null when allowed, or the seconds until the window resets when limited.
 *
 * A null key (the client IP is unknown: TRUSTED_PROXY_HOPS unset, or no parsable forwarding
 * header) is NOT limited. Pooling every unknown client into one shared bucket would let anyone
 * lock every browser in the company out of refreshing with a few dozen junk requests. Per-grant
 * and per-person limits still apply, and the reverse proxy adds a coarse global limit.
 */
export function hit(kind: ExtLimit, key: string | null): number | null {
  if (key === null || key === "") return null;
  const { max, windowMs } = EXT_LIMITS[kind];
  const k = `${kind}:${key}`;
  const now = Date.now();
  const b = buckets.get(k);
  if (!b || b.resetAt <= now) {
    buckets.set(k, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 50_000) for (const [kk, v] of buckets) if (v.resetAt <= now) buckets.delete(kk);
    return null;
  }
  b.count += 1;
  return b.count > max ? Math.max(1, Math.ceil((b.resetAt - now) / 1000)) : null;
}

/**
 * Is this bucket already exhausted? Does not count a hit. Lets a caller refuse before doing
 * expensive work (a database lookup for a guessed token) and count only the failures.
 */
export function peek(kind: ExtLimit, key: string | null): number | null {
  if (key === null || key === "") return null;
  const b = buckets.get(`${kind}:${key}`);
  const now = Date.now();
  if (!b || b.resetAt <= now) return null;
  return b.count >= EXT_LIMITS[kind].max ? Math.max(1, Math.ceil((b.resetAt - now) / 1000)) : null;
}

/** Tests. */
export function resetExtRateLimits() {
  buckets.clear();
}
