import "server-only";
/**
 * Signed, short-lived URLs for the sandboxed demo origin (DEMO-02). The demo origin never
 * receives the portal session cookie, so access is carried by an HMAC token bound to the
 * demo id, an expiry and a purpose. Tokens are minted only after the viewer was authorized
 * (portal user with document access, or a valid share link that embeds this demo).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/platform/env";

const key = () => createHmac("sha256", env().BETTER_AUTH_SECRET).update("kw-demo-frame-v1").digest();

/** The payload signed for a token: portal embeds bind the demo; share-page embeds also bind the link ("share" purpose). */
function sign(demoId: string, exp: number, linkId?: string | null): string {
  const payload = linkId ? `share|${demoId}|${linkId}|${exp}` : `${demoId}|${exp}`;
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

export function mintFrameToken(demoId: string, ttlSeconds = 30 * 60, linkId?: string | null): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return linkId ? `${demoId}.${linkId}.${exp}.${sign(demoId, exp, linkId)}` : `${demoId}.${exp}.${sign(demoId, exp)}`;
}

export interface VerifiedFrameToken {
  demoId: string;
  /** Set for a share-page embed: the frame route serves it only while that link is active and embeds this demo. */
  linkId: string | null;
}

const UUID = "[0-9a-f-]{36}";
const PORTAL_TOKEN = new RegExp(`^(${UUID})\\.(\\d{9,11})\\.([A-Za-z0-9_-]{43})$`);
const SHARE_TOKEN = new RegExp(`^(${UUID})\\.(${UUID})\\.(\\d{9,11})\\.([A-Za-z0-9_-]{43})$`);

/** Verify a frame token (signature + expiry). A share-bound token must still be checked against its link. */
export function verifyFrameTokenDetail(token: string): VerifiedFrameToken | null {
  const share = SHARE_TOKEN.exec(token);
  const portal = share ? null : PORTAL_TOKEN.exec(token);
  if (!share && !portal) return null;
  const [demoId, linkId, expStr, sig] = share ? [share[1], share[2], share[3], share[4]] : [portal![1], null, portal![2], portal![3]];
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const expected = Buffer.from(sign(demoId, exp, linkId));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given) ? { demoId, linkId } : null;
}

/** The demo id of a valid token (portal or share embed). Callers serving a share embed must also check its link. */
export function verifyFrameToken(token: string): string | null {
  return verifyFrameTokenDetail(token)?.demoId ?? null;
}

export function demoOrigin(): string {
  return new URL(env().DEMO_ORIGIN).origin;
}

export function frameUrl(demoId: string, ttlSeconds?: number): string {
  return `${demoOrigin()}/api/demos/frame/${mintFrameToken(demoId, ttlSeconds)}`;
}

/**
 * Frame URL for a demo embedded in a share page: bound to the link, so revoking the link (or its expiry) stops
 * the frame too, not just the page (DOC-04).
 */
export function shareFrameUrl(demoId: string, linkId: string, ttlSeconds = 60 * 60): string {
  return `${demoOrigin()}/api/demos/frame/${mintFrameToken(demoId, ttlSeconds, linkId)}`;
}

/** Production CSP for the demo document (frame-ancestors only works as a header). */
export function demoCspHeader(): string {
  const portal = new URL(env().APP_URL).origin;
  // `sandbox allow-scripts`: the document always runs in an opaque origin, also when the frame URL is opened as a
  // top-level page (frame-ancestors does not apply there): no cookies or storage on the demo origin, no top navigation.
  return `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${portal}; sandbox allow-scripts`;
}
