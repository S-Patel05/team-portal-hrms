import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { getActor } from "@/platform/authz";
import { openFileForActor } from "@/platform/storage";
import { IMAGE_TYPES } from "@/platform/storage";

/** Inline images for avatars/logos: session-bound and policy-checked (policy must allowInline). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) return new NextResponse(null, { status: 401 });
  try {
    const { file, policy, body, size } = await openFileForActor(actor, id);
    if (!policy.allowInline || !IMAGE_TYPES.includes(file.contentType)) return new NextResponse(null, { status: 404 });
    return new Response(Readable.toWeb(body) as ReadableStream, {
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(size),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
