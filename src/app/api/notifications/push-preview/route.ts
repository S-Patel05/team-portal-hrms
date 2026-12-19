import { NextResponse } from "next/server";
import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { pushPreview } from "@/platform/notifications/push";

export const dynamic = "force-dynamic";

/**
 * What the service worker (public/sw.js) shows for a push: the signed-in person's own
 * notification only (404 otherwise, and 401 when signed out, so the worker falls back to a
 * generic line). Pushes themselves carry ids only.
 */
export const GET = defineRoute({
  name: "notifications.pushPreview",
  query: z.object({ id: z.string().uuid() }),
  allowReadOnly: true,
  handler: async ({ actor, query }) => NextResponse.json(await pushPreview(actor, query.id), { headers: { "Cache-Control": "private, no-store" } }),
});
