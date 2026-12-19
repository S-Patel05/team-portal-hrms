import { NextResponse, type NextRequest } from "next/server";
import { getActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { getDemo } from "@/modules/demos/service";

/** Validation thumbnail (JPEG captured in the sandboxed headless run) for the demo cards. */
export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return new NextResponse(null, { status: 401 });
  const { id } = await params;
  try {
    const demo = await getDemo(actor, id);
    const m = demo.thumbnail ? /^data:image\/jpeg;base64,(.+)$/.exec(demo.thumbnail) : null;
    if (!m) return new NextResponse(null, { status: 404 });
    const bytes = Buffer.from(m[1], "base64");
    return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(bytes.length), "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
  } catch (err) {
    return new NextResponse(null, { status: isAppError(err) ? err.status : 500 });
  }
}
