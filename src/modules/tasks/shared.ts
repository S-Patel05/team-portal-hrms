/**
 * Client-safe action-item helpers: labels, overdue math and typed portal links (TASK-03).
 */
import type { ActionItemLinkType, ActionItemPriority, ActionItemStatus } from "./schema-constants";

export const PRIORITY_RANK: Record<ActionItemPriority, number> = { urgent: 4, high: 3, medium: 2, low: 1 };

export const STATUS_LABELS: Record<ActionItemStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

export const PRIORITY_LABELS: Record<ActionItemPriority, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function isOverdue(item: { dueDate: string | null; status: ActionItemStatus }, today: string): boolean {
  return !!item.dueDate && item.status !== "done" && item.dueDate < today;
}

/** Whole days an item is overdue (0 if not). Dates are ISO "YYYY-MM-DD". */
export function daysOverdue(dueDate: string | null, today: string): number {
  if (!dueDate || dueDate >= today) return 0;
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

// ---------------------------------------------------------------- typed links (TASK-03)

export interface LinkTarget {
  entityType: ActionItemLinkType;
  entityId: string;
  projectId: string | null;
  refKey: string | null;
}

const ID = "[A-Za-z0-9][A-Za-z0-9_-]{2,63}";
const REQ_KEY = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{1,5}$/;

/** Normalise a requirement key ("req-ord-014" → "REQ-ORD-014"); null if it is not one. */
export function normaliseRequirementKey(raw: string): string | null {
  const k = raw.trim().toUpperCase();
  return REQ_KEY.test(k) ? k : null;
}

/**
 * Parse a portal URL or path into a typed link target. Accepts
 *   /projects/<projectId>
 *   /projects/<projectId>/specs/<specId>
 *   /projects/<projectId>/specs/<specId>?req=REQ-ORD-014   (or #REQ-ORD-014)
 * with or without the origin. Returns null for anything else (we never store free URLs:
 * links are references into the portal, resolved by the owning module).
 */
export function parseLinkTarget(input: string): LinkTarget | null {
  const raw = input.trim();
  if (!raw) return null;
  let path = raw;
  let query = "";
  let hash = "";
  try {
    const u = new URL(raw, "http://portal.local");
    path = u.pathname;
    query = u.search;
    hash = u.hash;
  } catch {
    return null;
  }
  const spec = new RegExp(`^/projects/(${ID})/specs/(${ID})(?:/.*)?$`).exec(path);
  if (spec) {
    const req = new URLSearchParams(query).get("req") ?? (hash ? decodeURIComponent(hash.slice(1)) : "");
    const key = req ? normaliseRequirementKey(req) : null;
    return key
      ? { entityType: "requirement", entityId: spec[2], projectId: spec[1], refKey: key }
      : { entityType: "spec", entityId: spec[2], projectId: spec[1], refKey: null };
  }
  const project = new RegExp(`^/projects/(${ID})(?:/.*)?$`).exec(path);
  if (project) return { entityType: "project", entityId: project[1], projectId: project[1], refKey: null };
  return null;
}

/** Href for a stored link (routes owned by ENGINE / SPECS). */
export function linkHref(link: LinkTarget): string {
  switch (link.entityType) {
    case "project":
      return `/projects/${encodeURIComponent(link.entityId)}`;
    case "spec":
      return link.projectId
        ? `/projects/${encodeURIComponent(link.projectId)}/specs/${encodeURIComponent(link.entityId)}`
        : `/projects`;
    case "requirement":
      return link.projectId
        ? `/projects/${encodeURIComponent(link.projectId)}/specs/${encodeURIComponent(link.entityId)}?req=${encodeURIComponent(link.refKey ?? "")}`
        : `/projects`;
  }
}

export const LINK_TYPE_LABELS: Record<ActionItemLinkType, string> = {
  project: "Client project",
  spec: "Spec",
  requirement: "Requirement",
};
