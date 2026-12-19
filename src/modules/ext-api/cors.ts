/**
 * CORS for /api/ext/v1 (EXT-01). Only the exact `chrome-extension://<id>` origins of the
 * extensions listed in EXTENSION_IDS are answered; never `*`, never credentials (the API takes
 * bearer tokens only, so cookies are irrelevant and must stay that way). Any other Origin,
 * including the portal's own, is refused by the router.
 */
import { isAllowedOrigin } from "@/modules/devices/config";

export const EXT_CORS = {
  methods: "GET, POST, PUT, DELETE, OPTIONS",
  headers: "Authorization, Content-Type",
  /** Seconds the browser may cache a preflight. */
  maxAge: "600",
  expose: "Retry-After, X-Kw-Ext-Api",
} as const;

/** CORS headers for a response to `origin`; empty for an origin that is not allowed. */
export function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin || !isAllowedOrigin(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Expose-Headers": EXT_CORS.expose,
    Vary: "Origin",
  };
}

/** Headers of a successful preflight (OPTIONS) from an allowed extension. */
export function preflightHeaders(origin: string): Record<string, string> {
  return {
    ...corsHeaders(origin),
    "Access-Control-Allow-Methods": EXT_CORS.methods,
    "Access-Control-Allow-Headers": EXT_CORS.headers,
    "Access-Control-Max-Age": EXT_CORS.maxAge,
  };
}
