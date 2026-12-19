import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { env } from "@/platform/env";
import { CLIENT_IP_HEADER } from "@/platform/http/client-ip";
import { buildContentSecurityPolicy, newNonce, NONCE_HEADER } from "@/platform/http/csp";

/** Pages that render without a session (sign-in and the public share page). */
const PUBLIC_PAGE = /^\/(?:sign-in(?:\/|$)|share\/[^/]+\/?$)/;
/** Route handlers below /share serve files with their own CSP; leave their headers alone. */
const SHARE_FILE_ROUTE = /^\/share\/[^/]+\/./;

/**
 * Two jobs, neither of them authorization:
 * 1. A per-request nonce Content-Security-Policy on every page (src/platform/http/csp.ts).
 * 2. An optimistic sign-in redirect for app pages. It is not a security boundary: every page,
 *    action and route re-checks the session and permissions in the service layer.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (SHARE_FILE_ROUTE.test(pathname)) return NextResponse.next();

  if (!PUBLIC_PAGE.test(pathname) && !getSessionCookie(request, { cookiePrefix: "kw" })) {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    // The extension's Connect page needs its query (extension id, PKCE challenge, state) after sign-in.
    const next = pathname.startsWith("/connect/") ? `${pathname}${request.nextUrl.search}` : pathname;
    url.search = pathname !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : "";
    return NextResponse.redirect(url);
  }

  const nonce = newNonce();
  const csp = buildContentSecurityPolicy({
    nonce,
    demoOrigin: env().DEMO_ORIGIN,
    dev: process.env.NODE_ENV === "development",
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(NONCE_HEADER, nonce);
  // Next.js reads the nonce from the request's CSP header for its own scripts.
  requestHeaders.set("content-security-policy", csp);
  // Only the auth route sets this (from TRUSTED_PROXY_HOPS); never accept it from the client.
  requestHeaders.delete(CLIENT_IP_HEADER);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|brand|fonts|favicon.ico|favicon.svg|icon.svg|apple-icon.png|apple-touch-icon.png|sw.js).*)",
  ],
};
