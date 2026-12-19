import "server-only";
import { and, eq, inArray, isNull, type SQL } from "drizzle-orm";
import type { DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { extensionGrants, type GrantRevokeReason } from "./schema";

/**
 * Revoke connected browsers (EXT-02) inside the caller's transaction, one audit row each.
 * Revoked grants stop authenticating on the very next request (tokens are looked up in the
 * database every call), so no token list has to be invalidated separately. Kept free of other
 * module imports: the identity service calls `revokeGrantsForUser` from `revokeAllSessions`.
 */
export async function revokeGrants(
  conn: DbOrTx,
  where: { grantIds?: readonly string[]; employeeId?: string; userId?: string },
  by: { actor: Actor | null; reason: GrantRevokeReason; now?: Date },
): Promise<{ id: string; employeeId: string; deviceLabel: string }[]> {
  const conds: SQL[] = [isNull(extensionGrants.revokedAt)];
  if (where.grantIds) {
    if (where.grantIds.length === 0) return [];
    conds.push(inArray(extensionGrants.id, [...where.grantIds]));
  }
  if (where.employeeId) conds.push(eq(extensionGrants.employeeId, where.employeeId));
  if (where.userId) conds.push(eq(extensionGrants.userId, where.userId));
  if (conds.length === 1) throw new Error("revokeGrants needs grant ids, an employee or a user");
  const rows = await conn
    .update(extensionGrants)
    .set({ revokedAt: by.now ?? new Date(), revokedBy: by.actor?.kind === "user" ? by.actor.employeeId : null, revokeReason: by.reason })
    .where(and(...conds))
    .returning({ id: extensionGrants.id, employeeId: extensionGrants.employeeId, deviceLabel: extensionGrants.deviceLabel });
  for (const r of rows) {
    await audit(by.actor, "device.revoke", { type: "extension_grant", id: r.id }, { reason: by.reason, employeeId: r.employeeId }, { tx: conn, sensitive: by.reason === "refresh_reuse" || by.reason === "code_reuse" });
  }
  return rows;
}

/**
 * "Sign out everywhere" (AUTH-05): deactivation and sign-in identity changes end every portal
 * session AND every connected browser of the person, in the same transaction.
 */
export async function revokeGrantsForUser(conn: DbOrTx, userId: string): Promise<number> {
  return (await revokeGrants(conn, { userId }, { actor: null, reason: "signed_out_everywhere" })).length;
}
