import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { getActor } from "@/platform/authz";
import { openFileForActor, verifyFileSignature } from "@/platform/storage";
import { isAppError } from "@/platform/errors";

/**
 * Signed, short-lived private download (PITFALLS B1/B2). Requires: a valid session for
 * the SAME employee the URL was minted for, an unexpired HMAC signature, and the owning
 * module's access policy. Streams with attachment disposition + nosniff + no-store.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  const sp = request.nextUrl.searchParams;
  const exp = Number(sp.get("exp"));
  const disposition = sp.get("d") === "inline" ? "inline" : "attachment";
  if (!verifyFileSignature(id, actor.employeeId, exp, disposition, sp.get("sig") ?? "")) {
    return NextResponse.json({ error: "This download link has expired. Please try again." }, { status: 403 });
  }
  try {
    const { file, body, size } = await openFileForActor(actor, id);
    return new Response(Readable.toWeb(body) as ReadableStream, {
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(size),
        "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (err) {
    const status = isAppError(err) ? err.status : 500;
    return NextResponse.json({ error: isAppError(err) ? err.message : "Download failed" }, { status });
  }
}
