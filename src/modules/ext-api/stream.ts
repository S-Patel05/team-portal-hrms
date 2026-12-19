import "server-only";

/**
 * GET /api/ext/v1/stream (EXT-07): the side panel's realtime feed while it is open. Same hub and
 * payloads as the portal's shell stream (ids and event types only; the panel refetches through
 * the API), limited to the connection's scopes. The connection, not a portal session, is
 * re-checked every 30 s (`revalidateStreamActor` → `revalidateConnectionActor`), so revoking the
 * browser or deactivating the person ends the stream within the AUTH-05 window.
 */
import { createSseResponse } from "@/platform/realtime/sse";
import { channels } from "@/platform/realtime/publish";
import { grantHasScope } from "@/modules/devices/scopes";
import type { AuthenticatedConnection } from "@/modules/devices/service";

/** Channels a connection may listen to: its own (notifications, revocation) plus its scopes' shared ones. */
export function streamChannels(conn: Pick<AuthenticatedConnection, "grant" | "actor">): string[] {
  const out = [channels.employee(conn.actor.employeeId)];
  if (grantHasScope(conn.grant, "chat")) out.push(channels.chat(conn.actor.employeeId));
  if (grantHasScope(conn.grant, "approvals")) out.push(channels.approvals);
  if (grantHasScope(conn.grant, "tasks")) out.push(channels.tasks);
  return out;
}

export function extStream(request: Request, conn: AuthenticatedConnection, cors: Record<string, string>): Response {
  const res = createSseResponse({ actor: conn.actor, channels: streamChannels(conn), request });
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}
