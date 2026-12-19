/**
 * Pure action-item rules (no DB): who may see, manage, and work on an item, plus the
 * link-target parser. The service evaluates these per row; list queries use the matching
 * SQL predicate in service.ts (kept equivalent by tests).
 */
import { can, scopeOf } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import type { ActionItemStatus } from "./schema-constants";

export interface ItemFacts {
  creatorId: string;
  assigneeEmployeeId: string | null;
  assigneeTeamId: string | null;
  isPersonal: boolean;
}

/** Does the actor's `tasks.assign` scope cover this employee? */
export function assignScopeCoversEmployee(actor: Actor, employeeId: string): boolean {
  return can(actor, "tasks.assign", { employeeId });
}

/** Does the actor's `tasks.assign` scope cover this team (org scope, or a team they lead)? */
export function assignScopeCoversTeam(actor: Actor, teamId: string): boolean {
  const scope = scopeOf(actor, "tasks.assign");
  if (!scope) return false;
  if (scope === "org") return true;
  return actor.ledTeamIds.includes(teamId);
}

function coversAssignee(actor: Actor, item: ItemFacts): boolean {
  if (item.assigneeTeamId && assignScopeCoversTeam(actor, item.assigneeTeamId)) return true;
  if (item.assigneeEmployeeId && assignScopeCoversEmployee(actor, item.assigneeEmployeeId)) return true;
  return false;
}

/** Visibility: personal items are private to their owner; others to the people involved and assigners in scope. */
export function canViewItem(actor: Actor, item: ItemFacts): boolean {
  if (item.creatorId === actor.employeeId) return true;
  if (item.assigneeEmployeeId === actor.employeeId) return true;
  if (item.isPersonal) return false;
  if (item.assigneeTeamId && actor.teamIds.includes(item.assigneeTeamId)) return true;
  return coversAssignee(actor, item);
}

/** Edit fields, reassign, delete: the creator, or an assigner whose scope covers the assignee. */
export function canManageItem(actor: Actor, item: ItemFacts): boolean {
  if (item.creatorId === actor.employeeId) return true;
  if (item.isPersonal) return false;
  return coversAssignee(actor, item);
}

/** Change status, comment, link: managers plus the assignee or any member of the assigned team. */
export function canWorkOnItem(actor: Actor, item: ItemFacts): boolean {
  if (canManageItem(actor, item)) return true;
  if (item.assigneeEmployeeId === actor.employeeId) return true;
  if (item.assigneeTeamId && actor.teamIds.includes(item.assigneeTeamId)) return true;
  return false;
}

/** A team item not yet claimed can be claimed by any member of that team. */
export function canClaimItem(actor: Actor, item: ItemFacts & { status: ActionItemStatus }): boolean {
  return (
    !!item.assigneeTeamId &&
    actor.teamIds.includes(item.assigneeTeamId) &&
    item.assigneeEmployeeId !== actor.employeeId &&
    item.status !== "done"
  );
}

export * from "./shared";
