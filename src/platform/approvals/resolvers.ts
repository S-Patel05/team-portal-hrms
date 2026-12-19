import "server-only";
import { and, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { ROLE_PERMISSIONS, roleMayHold, type Permission, type Role } from "../authz/permissions";
import { permissionOverrides } from "../authz/schema";
import { employees, teamMemberships } from "@/modules/org/schema";

/** Leads of the employee's teams (primary team first), excluding the employee. */
export async function teamLeadsOf(employeeId: string, conn: DbOrTx = db): Promise<string[]> {
  const myTeams = await conn
    .select({ teamId: teamMemberships.teamId, isPrimary: teamMemberships.isPrimary })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.employeeId, employeeId), isNull(teamMemberships.leftAt)));
  if (myTeams.length === 0) return [];
  const primary = myTeams.find((t) => t.isPrimary)?.teamId;
  const teamIds = primary ? [primary] : myTeams.map((t) => t.teamId);
  const leads = await conn
    .select({ id: teamMemberships.employeeId })
    .from(teamMemberships)
    .innerJoin(employees, eq(employees.id, teamMemberships.employeeId))
    .where(
      and(
        inArray(teamMemberships.teamId, teamIds),
        eq(teamMemberships.isLead, true),
        isNull(teamMemberships.leftAt),
        ne(teamMemberships.employeeId, employeeId),
        eq(employees.status, "active"),
      ),
    );
  return [...new Set(leads.map((l) => l.id))];
}

export async function reportingManagerOf(employeeId: string, conn: DbOrTx = db): Promise<string | null> {
  const [e] = await conn.select({ m: employees.reportingManagerId }).from(employees).where(eq(employees.id, employeeId));
  return e?.m ?? null;
}

/** Active employees whose role default or explicit grant includes `permission` at org scope. */
export async function employeesWithPermission(permission: Permission, conn: DbOrTx = db, opts: { excludeId?: string } = {}): Promise<string[]> {
  const roles = (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((r) => ROLE_PERMISSIONS[r][permission] === "org" && roleMayHold(r, permission));
  const byRole = roles.length
    ? await conn.select({ id: employees.id }).from(employees).where(and(inArray(employees.role, roles), eq(employees.status, "active")))
    : [];
  // Live overrides only (not withdrawn, not expired), exactly as the actor loader resolves them.
  const overrides = await conn
    .select({ id: permissionOverrides.employeeId, effect: permissionOverrides.effect, scope: permissionOverrides.scope, status: employees.status, role: employees.role })
    .from(permissionOverrides)
    .innerJoin(employees, eq(employees.id, permissionOverrides.employeeId))
    .where(
      and(
        eq(permissionOverrides.permission, permission),
        isNull(permissionOverrides.revokedAt),
        or(isNull(permissionOverrides.expiresAt), gt(permissionOverrides.expiresAt, new Date())),
      ),
    );
  const revoked = new Set(overrides.filter((o) => o.effect === "revoke").map((o) => o.id));
  // A narrow (self/team) grant never makes someone an org-wide holder (approver or recipient).
  const granted = overrides.filter((o) => o.effect === "grant" && o.scope === "org" && o.status === "active" && roleMayHold(o.role, permission)).map((o) => o.id);
  const ids = new Set([...byRole.map((r) => r.id), ...granted]);
  return [...ids].filter((id) => !revoked.has(id) && id !== opts.excludeId);
}

export interface ResolvedStep {
  label: string;
  approverIds: string[];
}

/**
 * Default two-level chain (LEAVE-04 style): Team Lead(s) → Manager level. If the requester
 * is themselves a lead (or has no lead), the first step is skipped and the request goes to
 * the next level up. Manager level = reporting manager if they hold `permission` at org
 * scope, else every org-scope holder of `permission`. Never routes to the requester.
 */
export async function defaultApprovalChain(requesterId: string, permission: Permission, conn: DbOrTx = db): Promise<ResolvedStep[]> {
  const steps: ResolvedStep[] = [];
  const leads = await teamLeadsOf(requesterId, conn);
  const orgApprovers = await employeesWithPermission(permission, conn, { excludeId: requesterId });
  const [requester] = await conn.select({ role: employees.role }).from(employees).where(eq(employees.id, requesterId));
  const requesterIsLeadOrAbove = requester && requester.role !== "employee";
  if (leads.length > 0 && !requesterIsLeadOrAbove) steps.push({ label: "Team Lead", approverIds: leads });
  const manager = await reportingManagerOf(requesterId, conn);
  const managerLevel = manager && orgApprovers.includes(manager) ? [manager] : orgApprovers;
  const finalLevel = managerLevel.filter((id) => !steps.some((s) => s.approverIds.length === 1 && s.approverIds[0] === id));
  if (finalLevel.length > 0) steps.push({ label: requesterIsLeadOrAbove ? "Next level" : "Manager", approverIds: finalLevel });
  return steps;
}
