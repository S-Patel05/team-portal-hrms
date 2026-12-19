import "server-only";
import { sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";

export const REALTIME_PG_CHANNEL = "kw_realtime";

export interface RealtimeMessage {
  channel: string;
  /** Small event descriptor: ids and types only. Clients refetch through authorized queries. */
  data: Record<string, unknown> & { type: string };
}

/**
 * Publish a realtime event via Postgres NOTIFY. Inside a transaction the notification is
 * delivered only on COMMIT. Never put sensitive values in `data` (8 KB limit, ids only).
 */
export async function publish(conn: DbOrTx, channel: string, data: RealtimeMessage["data"]): Promise<void> {
  const payload = JSON.stringify({ channel, data } satisfies RealtimeMessage);
  if (payload.length > 7500) throw new Error("Realtime payload too large; send ids only");
  await conn.execute(sql`select pg_notify(${REALTIME_PG_CHANNEL}, ${payload})`);
}

export const channels = {
  /** Per-employee private channel (notifications, session revocation). */
  employee: (employeeId: string) => `employee:${employeeId}`,
  /** Org-wide broadcast (presence changes, directory updates). */
  org: "org",
  presence: "presence",
  approvals: "approvals",
  /** Action items changed (create/status/assign/comment/delete): `{ type: "task.changed", id }`. */
  tasks: "tasks",
  /** Per-employee team-chat events (messages, reactions, typing, read state). Kept off `employee:` so chat traffic does not refetch the bell. */
  chat: (employeeId: string) => `chat:${employeeId}`,
} as const;
