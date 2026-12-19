import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { DbOrTx } from "@/platform/db/client";
import { ForbiddenError } from "@/platform/errors";
import type { Actor } from "@/platform/authz/actor";
import type { Role } from "@/platform/authz/permissions";
import { assertOwnerRules } from "@/platform/authz/owner";
import { teamMemberships, teams } from "../schema";

export interface TeamTag {
  id: string;
  name: string;
  slug: string;
  isPrimary: boolean;
  isLead: boolean;
}

/** Active team memberships for a set of employees (primary first, then by name). */
export async function teamsByEmployee(conn: DbOrTx, employeeIds: string[]): Promise<Map<string, TeamTag[]>> {
  const out = new Map<string, TeamTag[]>();
  if (employeeIds.length === 0) return out;
  const rows = await conn
    .select({
      employeeId: teamMemberships.employeeId,
      id: teams.id,
      name: teams.name,
      slug: teams.slug,
      isPrimary: teamMemberships.isPrimary,
      isLead: teamMemberships.isLead,
    })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(and(inArray(teamMemberships.employeeId, employeeIds), isNull(teamMemberships.leftAt), isNull(teams.archivedAt)));
  for (const r of rows) {
    const list = out.get(r.employeeId) ?? [];
    list.push({ id: r.id, name: r.name, slug: r.slug, isPrimary: r.isPrimary, isLead: r.isLead });
    out.set(r.employeeId, list);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));
  return out;
}

/** Only a Super Admin may change a Super Admin's record (PITFALLS A6 escalation guard). */
export function assertCanManageTarget(actor: Actor, targetRole: Role | string) {
  if (targetRole === "super_admin" && actor.role !== "super_admin" && actor.kind !== "system") {
    throw new ForbiddenError("Only a Super Admin can change a Super Admin’s record.");
  }
}

/**
 * `assertCanManageTarget` plus the Owner rule (BUILD-CONTRACT §10): only the Owner edits
 * the Owner's record.
 */
export async function assertCanManagePerson(conn: DbOrTx, actor: Actor, target: { id: string; role: Role | string }) {
  assertCanManageTarget(actor, target.role);
  await assertOwnerRules(conn, actor, target, "edit");
}

export const photoUrl = (fileId: string | null | undefined) => (fileId ? `/api/files/${fileId}/avatar` : null);

/** Field names whose values differ (for audit `fields`, never values). */
export function changedFields<T extends Record<string, unknown>>(before: T, patch: Partial<T>): string[] {
  return Object.keys(patch).filter((k) => patch[k] !== undefined && JSON.stringify(patch[k] ?? null) !== JSON.stringify(before[k] ?? null));
}
