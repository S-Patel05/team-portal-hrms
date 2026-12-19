import { NextResponse } from "next/server";
import { z } from "zod";
import { defineRoute } from "@/platform/http/route";
import { rotatePushSubscription } from "@/platform/notifications/push";

export const dynamic = "force-dynamic";

/**
 * Service worker `pushsubscriptionchange` (public/sw.js): move the caller's existing device
 * registration to the browser's new endpoint. Same-origin only (defineRoute checks Origin on
 * mutations); never creates a registration.
 */
export const POST = defineRoute({
  name: "notifications.pushRotate",
  body: z.object({
    oldEndpoint: z.string().url().max(1024),
    subscription: z.object({
      endpoint: z.string().url().max(1024),
      keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    }),
  }),
  handler: async ({ actor, body }) => {
    const moved = await rotatePushSubscription(actor, body.oldEndpoint, body.subscription);
    return NextResponse.json({ moved }, { headers: { "Cache-Control": "no-store" } });
  },
});
