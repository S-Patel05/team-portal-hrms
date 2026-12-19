import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { openShareLink, sharedFile } from "@/modules/share/public";

/** Images referenced by a share link's frozen client snapshot, and nothing else. */
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string; fileId: string }> }) {
  const { token, fileId } = await params;
  const res = await openShareLink(token, "image");
  if (!res.ok) return new NextResponse(null, { status: res.reason === "rate_limited" ? 429 : 404 });
  const f = await sharedFile(res.link, { kind: "image", fileId });
  if (!f) return new NextResponse(null, { status: 404 });
  return new Response(Readable.toWeb(f.body) as ReadableStream, {
    headers: {
      "Content-Type": f.contentType,
      "Content-Length": String(f.size),
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
