import "server-only";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db } from "../db/client";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import { permissionOverrides } from "./schema";
import { resolvePermissions, type PermissionOverride } from "./policy";
import { isPermission, type Role } from "./permissions";
import type { Actor } from "./actor";

/** Build an Actor for an employee (no session checks). Returns null if not active. */
export async function loadActorForEmployee(
  employeeId: string,
  ctx: { userId: string | null; sessionId: string | null; readOnly?: boolean; impersonator?: Actor["impersonator"]; allowInactive?: boolean },
): Promise<Actor | null> {
  const [emp] = await db
    .select({
      id: employees.id,
      code: employees.employeeCode,
      name: employees.displayName,
      email: employees.workEmail,
      role: employees.role,
      status: employees.status,
      timezone: employees.timezone,
      photoFileId: employees.photoFileId,
    })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  if (!emp) return null;
  if (emp.status !== "active" && !ctx.allowInactive) return null;

  const now = new Date();
  const [overrideRows, memberships, subtree] = await Promise.all([
    db
      .select({
        permission: permissionOverrides.permission,
        effect: permissionOverrides.effect,
        scope: permissionOverrides.scope,
        expiresAt: permissionOverrides.expiresAt,
      })
      .from(permissionOverrides)
      .where(
        and(
          eq(permissionOverrides.employeeId, emp.id),
          isNull(permissionOverrides.revokedAt),
          or(isNull(permissionOverrides.expiresAt), gt(permissionOverrides.expiresAt, now)),
        ),
      ),
    db
      .select({ teamId: teamMemberships.teamId, isLead: teamMemberships.isLead })
      .from(teamMemberships)
      .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
      .where(and(eq(teamMemberships.employeeId, emp.id), isNull(teamMemberships.leftAt), isNull(teams.archivedAt))),
    db.execute<{ id: string }>(sql`
      WITH RECURSIVE reports AS (
        SELECT id FROM employees WHERE reporting_manager_id = ${emp.id}
        UNION
        SELECT e.id FROM employees e JOIN reports r ON e.reporting_manager_id = r.id
      )
      SELECT id FROM reports
      UNION
      SELECT tm.employee_id AS id FROM team_memberships tm
      WHERE tm.left_at IS NULL AND tm.team_id IN (
        SELECT team_id FROM team_memberships WHERE employee_id = ${emp.id} AND is_lead AND left_at IS NULL
      )
    `),
  ]);

  const overrides: PermissionOverride[] = overrideRows
    .filter((o) => isPermission(o.permission))
    .map((o) => ({ ...o, permission: o.permission as PermissionOverride["permission"] }));

  const teamScope = new Set<string>(subtree.rows.map((r) => r.id));
  teamScope.add(emp.id);

  return {
    kind: "user",
    userId: ctx.userId,
    sessionId: ctx.sessionId,
    employeeId: emp.id,
    employeeCode: emp.code,
    name: emp.name,
    email: emp.email,
    role: emp.role as Role,
    timezone: emp.timezone,
    image: emp.photoFileId ? `/api/files/${emp.photoFileId}/avatar` : null,
    permissions: resolvePermissions(emp.role as Role, overrides, now),
    teamIds: memberships.map((m) => m.teamId),
    ledTeamIds: memberships.filter((m) => m.isLead).map((m) => m.teamId),
    teamScopeEmployeeIds: teamScope,
    readOnly: ctx.readOnly ?? false,
    impersonator: ctx.impersonator ?? null,
  };
}
