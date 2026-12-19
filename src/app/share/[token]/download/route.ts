import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { openShareLink, sharedFile } from "@/modules/share/public";

/** Stored PDF of a shared version (DOC-05/06). Token-bearer, rate-limited, logged, never re-rendered. */
export const dynamic = "force-dynamic";

const unavailable = () =>
  new NextResponse("This link is no longer available.", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" } });

export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const res = await openShareLink(token, "download");
  if (!res.ok) return res.reason === "rate_limited" ? new NextResponse("Too many requests", { status: 429 }) : unavailable();
  const f = await sharedFile(res.link, { kind: "pdf" });
  if (!f) return unavailable();
  return new Response(Readable.toWeb(f.body) as ReadableStream, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(f.size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
