/**
 * Pure chat access rules (no DB). The service loads the facts for a channel's subject and
 * asks these; list/search queries use the SQL twin `readableChannelsWhere` in service.ts
 * (kept equivalent by tests).
 *
 *   project channel  members + owner of the project, and holders of `projects.manage`
 *   task thread      whoever can see the action item (creator, assignee, the assigned team,
 *                    managers whose assign scope covers it); watchers follow, never widen
 *   team channel     the team's members
 *   direct message   its two participants
 *
 * Moderation (delete someone else's message): project owner / `projects.manage`; a task's
 * managers (`canManageItem`); the team's leads or `teams.manage` holders who are on the
 * team. Nobody moderates a DM. Moderators must also be able to read the channel.
 */
import { can } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { canManageItem, canViewItem, type ItemFacts } from "@/modules/tasks/policy";
import type { ChatChannelKind } from "./schema";

export type ChannelFacts =
  | { kind: "project"; projectId: string; ownerId: string; memberIds: readonly string[]; archived?: boolean }
  | { kind: "task"; taskId: string; item: ItemFacts; deleted: boolean }
  | { kind: "team"; teamId: string; archived?: boolean }
  | { kind: "dm"; participantIds: readonly string[] };

export function canReadChannel(actor: Actor, f: ChannelFacts): boolean {
  const me = actor.employeeId;
  switch (f.kind) {
    case "project":
      return f.ownerId === me || f.memberIds.includes(me) || can(actor, "projects.manage");
    case "task":
      return !f.deleted && canViewItem(actor, f.item);
    case "team":
      return actor.teamIds.includes(f.teamId);
    case "dm":
      return f.participantIds.includes(me);
  }
}

/** Posting, reacting and editing own messages need read access and a writable session. */
export function canPostInChannel(actor: Actor, f: ChannelFacts): boolean {
  if (actor.readOnly) return false;
  if ((f.kind === "project" || f.kind === "team") && f.archived) return false;
  return canReadChannel(actor, f);
}

export function canModerateChannel(actor: Actor, f: ChannelFacts): boolean {
  if (actor.readOnly || !canReadChannel(actor, f)) return false;
  switch (f.kind) {
    case "project":
      return f.ownerId === actor.employeeId || can(actor, "projects.manage");
    case "task":
      return canManageItem(actor, f.item);
    case "team":
      return actor.ledTeamIds.includes(f.teamId) || can(actor, "teams.manage");
    case "dm":
      return false;
  }
}

export function dmKeyFor(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** Channel reference used by the UI and URLs: `project:<projectId>`, `task:<itemId>`, `team:<teamId>`, `dm:<otherEmployeeId>`, or `id:<channelId>`. */
export interface ChannelRef {
  kind: ChatChannelKind | "id";
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseChannelRef(raw: string | null | undefined): ChannelRef | null {
  if (!raw) return null;
  const [kind, id] = raw.split(":");
  if (!id || !UUID.test(id)) return null;
  if (kind === "project" || kind === "task" || kind === "team" || kind === "dm" || kind === "id") return { kind, id: id.toLowerCase() };
  return null;
}

export function formatChannelRef(ref: ChannelRef): string {
  return `${ref.kind}:${ref.id}`;
}
