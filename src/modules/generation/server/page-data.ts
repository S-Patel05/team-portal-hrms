import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import type { Actor } from "@/platform/authz/actor";
import { assertProjectAccess } from "@/modules/clients/service";
import { clientContacts, projectMembers } from "@/modules/clients/schema";
import { employees } from "@/modules/org/schema";
import { getRunDetail } from "@/modules/engine/runs";

/** Client contact names for "answered by" suggestions (project access required). */
export async function listContactNames(actor: Actor, projectId: string): Promise<string[]> {
  const { project } = await assertProjectAccess(actor, projectId, "read");
  const rows = await db.select({ name: clientContacts.name }).from(clientContacts).where(eq(clientContacts.clientId, project.clientId)).orderBy(asc(clientContacts.createdAt));
  return rows.map((r) => r.name);
}

/**
 * team members who can be named as giving a team answer: the project owner and members
 * (plus the person recording), by work name only (BUILD-CONTRACT §9). The recorder is first.
 */
export async function listTeamPeople(actor: Actor, projectId: string): Promise<{ id: string; name: string }[]> {
  const { project } = await assertProjectAccess(actor, projectId, "read");
  const members = await db.select({ id: projectMembers.employeeId }).from(projectMembers).where(eq(projectMembers.projectId, projectId));
  const ids = [...new Set([actor.employeeId, project.ownerId, ...members.map((m) => m.id)].filter((x): x is string => Boolean(x)))];
  const rows = await db
    .select({ id: employees.id, name: employees.displayName })
    .from(employees)
    .where(and(inArray(employees.id, ids), eq(employees.status, "active")))
    .orderBy(asc(employees.displayName));
  const me = rows.find((r) => r.id === actor.employeeId);
  return [...(me ? [me] : []), ...rows.filter((r) => r.id !== actor.employeeId)];
}

/** Steps of a run for the live view. */
export async function runSteps(actor: Actor, runId: string) {
  const { run, steps, access } = await getRunDetail(actor, runId);
  return {
    run,
    access,
    steps: steps.map((s) => ({ key: s.stepKey, label: s.label, status: s.status, error: s.error, attempt: s.attempt })),
  };
}
