import { getActor } from "@/platform/authz";
import { createSseResponse } from "@/platform/realtime/sse";
import { channels } from "@/platform/realtime/publish";
import { hiddenFromViewAs } from "@/platform/notifications/private";

export const dynamic = "force-dynamic";

/**
 * Shell realtime stream: the actor's private channel + org-wide channels. Payloads are ids
 * and event types only; clients refetch through authorized queries. `createSseResponse`
 * re-validates the session and the employee every 30 s, so a deactivated user's stream (or
 * one whose session was revoked, e.g. by an alternate-email revocation) ends within the
 * AUTH-05 window.
 */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor) return new Response("Unauthenticated", { status: 401 });
  const subscribed = [
    channels.employee(actor.employeeId),
    channels.chat(actor.employeeId),
    channels.org,
    channels.presence,
    channels.approvals,
    channels.tasks,
  ];
  // "View as" streams the target's channel, but never their My space pings or private notification ids (ME-01).
  const drop = actor.impersonator ? (msg: { data: { type: string; private?: unknown } }) => hiddenFromViewAs(msg.data) : undefined;
  return createSseResponse({ actor, channels: subscribed, request, drop });
}
