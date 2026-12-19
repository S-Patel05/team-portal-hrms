import { NextResponse, type NextRequest } from "next/server";
import { demoOriginProblem, env } from "@/platform/env";
import { demoCspHeader, demoOrigin, verifyFrameTokenDetail } from "@/modules/demos/frame-token";
import { demoHtmlForFrame } from "@/modules/demos/service";
import { shareLinkEmbedsDemo } from "@/modules/share/public";

/**
 * Demo origin (DEMO-02). Serves a stored, validated demo ONLY when requested on the
 * separate demo origin (`DEMO_ORIGIN`, which never receives the portal session cookie),
 * with a valid signed token, the strict CSP header (no network, frame-ancestors = portal)
 * and no-store. The portal embeds it in `<iframe sandbox="allow-scripts">`, so the demo
 * runs with an opaque origin: no cookies, storage, forms, popups or top navigation.
 */
export const dynamic = "force-dynamic";

/**
 * The request's host, from the Host header. X-Forwarded-Host is honoured only when DEMO_TRUST_FORWARDED_HOST
 * is set (behind a trusted reverse proxy that overwrites it); otherwise a client-supplied header is ignored.
 */
function onDemoOrigin(request: NextRequest): boolean {
  const forwarded = env().DEMO_TRUST_FORWARDED_HOST ? request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() : null;
  const host = forwarded || request.headers.get("host") || "";
  return host.toLowerCase() === new URL(demoOrigin()).host.toLowerCase();
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  // Fail closed when the demo origin shares the portal's hostname (it would receive the session cookie).
  const misconfigured = demoOriginProblem(env().DEMO_ORIGIN, env().APP_URL);
  if (misconfigured) return new NextResponse(misconfigured, { status: 503, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  if (!onDemoOrigin(request)) return notFound();
  const { token } = await params;
  const verified = verifyFrameTokenDetail(token);
  const expired = () => new NextResponse("This demo link has expired. Reload the page that showed it.", { status: 403, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  if (!verified) return expired();
  // A share-page embed lives only as long as its link: revoked or expired links stop the frame too (DOC-04).
  if (verified.linkId && !(await shareLinkEmbedsDemo(verified.linkId, verified.demoId))) return expired();
  const html = await demoHtmlForFrame(verified.demoId);
  if (!html) return notFound();
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": demoCspHeader(),
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}
