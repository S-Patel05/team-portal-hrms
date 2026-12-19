import { NextResponse, type NextRequest } from "next/server";
import { getActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { demoDownload } from "@/modules/demos/service";

/**
 * Download a validated demo (DEMO-03) as an attachment. The file keeps the skeleton's meta
 * CSP, so it stays offline when opened from disk. Never rendered on the portal origin.
 */
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  const { id } = await params;
  try {
    const { html, filename } = await demoDownload(actor, id);
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const status = isAppError(err) ? err.status : 500;
    return NextResponse.json({ error: isAppError(err) ? err.message : "Download failed" }, { status });
  }
}
