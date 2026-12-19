import "server-only";

/**
 * Module "tasks" service (Actor-first DAL) — action items, TASK-01..04. Owner: WORK.
 * Every exported function takes `actor` first. Row-level rules live in ./policy (pure) and
 * the equivalent SQL predicate `visibleTo()` below, so lists and single reads agree.
 */
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type DbOrTx, type Tx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, scopeOf } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { jobQueue } from "@/platform/jobs";
import { channels, publish } from "@/platform/realtime/publish";
import { addDaysToDate, todayIn } from "@/platform/time";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import {
  actionItemComments,
  actionItemEvents,
  actionItemLinks,
  actionItems,
  type ActionItemEventKind,
  type ActionItemLinkType,
  type ActionItemPriority,
  type ActionItemStatus,
} from "./schema";
import {
  assignScopeCoversEmployee,
  assignScopeCoversTeam,
  canClaimItem,
  canManageItem,
  canViewItem,
  canWorkOnItem,
  isOverdue,
  linkHref,
  normaliseRequirementKey,
  parseLinkTarget,
  PRIORITY_RANK,
  type ItemFacts,
  type LinkTarget,
} from "./policy";
import {
  addLinkSchema,
  commentSchema,
  createItemSchema,
  listFilterSchema,
  reassignSchema,
  setStatusSchema,
  updateItemSchema,
  type AssigneeInput,
  type ListFilter,
} from "./validation";
import type { z } from "zod";

// ---------------------------------------------------------------- types

export interface PersonRef {
  id: string;
  name: string;
  image: string | null;
}

export interface ActionItemSummary {
  id: string;
  title: string;
  status: ActionItemStatus;
  priority: ActionItemPriority;
  dueDate: string | null;
  isPersonal: boolean;
  blockedReason: string | null;
  creator: PersonRef;
  assignee: PersonRef | null;
  team: { id: string; name: string } | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  commentCount: number;
  linkCount: number;
  overdue: boolean;
  canManage: boolean;
  canWork: boolean;
  canClaim: boolean;
}

export interface ActionItemLinkDTO {
  id: string;
  entityType: ActionItemLinkType;
  entityId: string;
  projectId: string | null;
  refKey: string | null;
  label: string;
  href: string;
  createdAt: Date;
}

export interface ActionItemCommentDTO {
  id: string;
  body: string;
  author: PersonRef;
  createdAt: Date;
  mine: boolean;
}

export interface ActionItemEventDTO {
  id: string;
  kind: ActionItemEventKind;
  fromStatus: ActionItemStatus | null;
  toStatus: ActionItemStatus | null;
  actorName: string | null;
  meta: Record<string, unknown>;
  at: Date;
}

export interface ActionItemDetail extends ActionItemSummary {
  description: string | null;
  startedAt: Date | null;
  completedBy: PersonRef | null;
  links: ActionItemLinkDTO[];
  comments: ActionItemCommentDTO[];
  events: ActionItemEventDTO[];
}

// ---------------------------------------------------------------- query building

const creator = alias(employees, "creator");
const assignee = alias(employees, "assignee");

const avatar = (photo: string | null) => (photo ? `/api/files/${photo}/avatar` : null);
/** Always-qualified outer reference for correlated subqueries (drizzle drops the table name in single-table selects). */
const ITEM_ID = sql.raw(`"action_items"."id"`);

const summaryFields = {
  id: actionItems.id,
  title: actionItems.title,
  status: actionItems.status,
  priority: actionItems.priority,
  dueDate: actionItems.dueDate,
  isPersonal: actionItems.isPersonal,
  blockedReason: actionItems.blockedReason,
  creatorId: actionItems.creatorId,
  creatorName: creator.displayName,
  creatorPhoto: creator.photoFileId,
  assigneeEmployeeId: actionItems.assigneeEmployeeId,
  assigneeName: assignee.displayName,
  assigneePhoto: assignee.photoFileId,
  assigneeTeamId: actionItems.assigneeTeamId,
  teamName: teams.name,
  completedAt: actionItems.completedAt,
  createdAt: actionItems.createdAt,
  updatedAt: actionItems.updatedAt,
  commentCount: sql<number>`(select count(*)::int from ${actionItemComments} c where c.item_id = ${ITEM_ID} and c.deleted_at is null)`,
  linkCount: sql<number>`(select count(*)::int from ${actionItemLinks} l where l.item_id = ${ITEM_ID})`,
};

type SummaryRow = {
  id: string;
  title: string;
  status: ActionItemStatus;
  priority: ActionItemPriority;
  dueDate: string | null;
  isPersonal: boolean;
  blockedReason: string | null;
  creatorId: string;
  creatorName: string;
  creatorPhoto: string | null;
  assigneeEmployeeId: string | null;
  assigneeName: string | null;
  assigneePhoto: string | null;
  assigneeTeamId: string | null;
  teamName: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  commentCount: number;
  linkCount: number;
};

function selectSummaries(conn: DbOrTx = db) {
  return conn
    .select(summaryFields)
    .from(actionItems)
    .innerJoin(creator, eq(creator.id, actionItems.creatorId))
    .leftJoin(assignee, eq(assignee.id, actionItems.assigneeEmployeeId))
    .leftJoin(teams, eq(teams.id, actionItems.assigneeTeamId));
}

function toSummary(actor: Actor, r: SummaryRow, today: string): ActionItemSummary {
  const facts: ItemFacts & { status: ActionItemStatus } = {
    creatorId: r.creatorId,
    assigneeEmployeeId: r.assigneeEmployeeId,
    assigneeTeamId: r.assigneeTeamId,
    isPersonal: r.isPersonal,
    status: r.status,
  };
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    priority: r.priority,
    dueDate: r.dueDate,
    isPersonal: r.isPersonal,
    blockedReason: r.blockedReason,
    creator: { id: r.creatorId, name: r.creatorName, image: avatar(r.creatorPhoto) },
    assignee: r.assigneeEmployeeId ? { id: r.assigneeEmployeeId, name: r.assigneeName ?? "Former employee", image: avatar(r.assigneePhoto) } : null,
    team: r.assigneeTeamId ? { id: r.assigneeTeamId, name: r.teamName ?? "Archived team" } : null,
    completedAt: r.completedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    commentCount: r.commentCount,
    linkCount: r.linkCount,
    overdue: isOverdue(r, today),
    canManage: canManageItem(actor, facts),
    canWork: canWorkOnItem(actor, facts),
    canClaim: canClaimItem(actor, facts),
  };
}

const NONE = "00000000-0000-0000-0000-000000000000";
const ids = (xs: readonly string[]) => (xs.length ? [...xs] : [NONE]);

/** SQL twin of `canViewItem` (kept equivalent by tests). */
export function visibleTo(actor: Actor): SQL {
  const me = actor.employeeId;
  const assignScope = scopeOf(actor, "tasks.assign");
  const parts: (SQL | undefined)[] = [
    eq(actionItems.creatorId, me),
    eq(actionItems.assigneeEmployeeId, me),
    and(eq(actionItems.isPersonal, false), inArray(actionItems.assigneeTeamId, ids(actor.teamIds))),
  ];
  if (assignScope === "org") parts.push(eq(actionItems.isPersonal, false));
  else if (assignScope === "team") {
    parts.push(
      and(
        eq(actionItems.isPersonal, false),
        or(
          inArray(actionItems.assigneeEmployeeId, ids([...actor.teamScopeEmployeeIds])),
          inArray(actionItems.assigneeTeamId, ids(actor.ledTeamIds)),
        ),
      ),
    );
  }
  return and(isNull(actionItems.deletedAt), or(...parts))!;
}

const OPEN: ActionItemStatus[] = ["todo", "in_progress", "blocked"];

function viewPredicate(actor: Actor, view: "mine" | "assigned" | "team"): SQL {
  const me = actor.employeeId;
  switch (view) {
    case "mine":
      return or(
        eq(actionItems.assigneeEmployeeId, me),
        and(inArray(actionItems.assigneeTeamId, ids(actor.teamIds)), isNull(actionItems.assigneeEmployeeId)),
      )!;
    case "assigned":
      return and(eq(actionItems.creatorId, me), eq(actionItems.isPersonal, false))!;
    case "team": {
      const scope = scopeOf(actor, "tasks.assign");
      const parts: (SQL | undefined)[] = [inArray(actionItems.assigneeTeamId, ids([...actor.teamIds, ...actor.ledTeamIds]))];
      if (scope === "org") parts.push(sql`true`);
      else if (scope === "team") parts.push(inArray(actionItems.assigneeEmployeeId, ids([...actor.teamScopeEmployeeIds].filter((id) => id !== me))));
      return and(eq(actionItems.isPersonal, false), or(...parts))!;
    }
  }
}

function orderBy(today: string) {
  return [
    sql`case when ${actionItems.status} <> 'done' and ${actionItems.dueDate} < ${today}::date then 0 else 1 end`,
    sql`case ${actionItems.status} when 'blocked' then 0 when 'in_progress' then 1 when 'todo' then 2 else 3 end`,
    sql`${actionItems.dueDate} asc nulls last`,
    sql`case ${actionItems.priority} when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`,
    desc(actionItems.createdAt),
  ];
}

// ---------------------------------------------------------------- reads

/** TASK-04: My items / Assigned by me / Team items with filters. Overdue first. */
export async function listItems(actor: Actor, filter: ListFilter = {}): Promise<ActionItemSummary[]> {
  authorize(actor, "tasks.self");
  const f = listFilterSchema.parse(filter);
  const today = todayIn(actor.timezone);
  const statuses = f.status?.length ? f.status : OPEN;
  const conds: (SQL | undefined)[] = [visibleTo(actor), viewPredicate(actor, f.view), inArray(actionItems.status, statuses)];
  if (f.priority?.length) conds.push(inArray(actionItems.priority, f.priority));
  if (f.assigneeId) conds.push(eq(actionItems.assigneeEmployeeId, f.assigneeId));
  if (f.teamId) conds.push(eq(actionItems.assigneeTeamId, f.teamId));
  if (f.q) conds.push(ilike(actionItems.title, `%${f.q.replace(/[%_\\]/g, "")}%`));
  switch (f.due) {
    case "overdue":
      conds.push(lt(actionItems.dueDate, today), ne(actionItems.status, "done"));
      break;
    case "today":
      conds.push(eq(actionItems.dueDate, today));
      break;
    case "week":
      conds.push(gte(actionItems.dueDate, today), lte(actionItems.dueDate, addDaysToDate(today, 7)));
      break;
    case "none":
      conds.push(isNull(actionItems.dueDate));
      break;
  }
  const rows = await selectSummaries()
    .where(and(...conds))
    .orderBy(...orderBy(today))
    .limit(f.limit);
  return rows.map((r) => toSummary(actor, r, today));
}

export interface ViewCounts {
  mine: { open: number; overdue: number };
  assigned: { open: number; overdue: number };
  team: { open: number; overdue: number };
}

/** Badge counts for the three views (open + overdue). */
export async function countViews(actor: Actor): Promise<ViewCounts> {
  authorize(actor, "tasks.self");
  const today = todayIn(actor.timezone);
  const one = async (view: "mine" | "assigned" | "team") => {
    const [r] = await db
      .select({
        open: sql<number>`count(*)::int`,
        overdue: sql<number>`count(*) filter (where ${actionItems.dueDate} < ${today}::date)::int`,
      })
      .from(actionItems)
      .where(and(visibleTo(actor), viewPredicate(actor, view), inArray(actionItems.status, OPEN)));
    return { open: r?.open ?? 0, overdue: r?.overdue ?? 0 };
  };
  const [mine, assigned, team] = await Promise.all([one("mine"), one("assigned"), one("team")]);
  return { mine, assigned, team };
}

async function loadFacts(conn: DbOrTx, id: string) {
  const [row] = await conn.select().from(actionItems).where(and(eq(actionItems.id, id), isNull(actionItems.deletedAt))).limit(1);
  return row ?? null;
}

async function requireVisible(actor: Actor, id: string, conn: DbOrTx = db) {
  const row = await loadFacts(conn, id);
  if (!row || !canViewItem(actor, row)) throw new NotFoundError("That task doesn’t exist or isn’t shared with you.");
  return row;
}

export async function getItem(actor: Actor, id: string): Promise<ActionItemDetail> {
  authorize(actor, "tasks.self");
  const row = await requireVisible(actor, id);
  const today = todayIn(actor.timezone);
  const completer = alias(employees, "completer");
  const eventActor = alias(employees, "event_actor");
  const [[summary], links, comments, events, completedBy] = await Promise.all([
    selectSummaries().where(eq(actionItems.id, id)).limit(1),
    db.select().from(actionItemLinks).where(eq(actionItemLinks.itemId, id)).orderBy(asc(actionItemLinks.createdAt)),
    db
      .select({
        id: actionItemComments.id,
        body: actionItemComments.body,
        createdAt: actionItemComments.createdAt,
        authorId: actionItemComments.authorId,
        authorName: employees.displayName,
        authorPhoto: employees.photoFileId,
      })
      .from(actionItemComments)
      .innerJoin(employees, eq(employees.id, actionItemComments.authorId))
      .where(and(eq(actionItemComments.itemId, id), isNull(actionItemComments.deletedAt)))
      .orderBy(asc(actionItemComments.createdAt)),
    db
      .select({
        id: actionItemEvents.id,
        kind: actionItemEvents.kind,
        fromStatus: actionItemEvents.fromStatus,
        toStatus: actionItemEvents.toStatus,
        meta: actionItemEvents.meta,
        at: actionItemEvents.at,
        actorName: eventActor.displayName,
      })
      .from(actionItemEvents)
      .leftJoin(eventActor, eq(eventActor.id, actionItemEvents.actorId))
      .where(eq(actionItemEvents.itemId, id))
      .orderBy(desc(actionItemEvents.at))
      .limit(50),
    row.completedById
      ? db.select({ id: completer.id, name: completer.displayName, photo: completer.photoFileId }).from(completer).where(eq(completer.id, row.completedById))
      : Promise.resolve([]),
  ]);
  return {
    ...toSummary(actor, summary, today),
    description: row.description,
    startedAt: row.startedAt,
    completedBy: completedBy[0] ? { id: completedBy[0].id, name: completedBy[0].name, image: avatar(completedBy[0].photo) } : null,
    links: links.map((l) => ({
      id: l.id,
      entityType: l.entityType,
      entityId: l.entityId,
      projectId: l.projectId,
      refKey: l.refKey,
      label: l.label,
      href: linkHref(l),
      createdAt: l.createdAt,
    })),
    comments: comments.map((c) => ({
      id: c.id,
      body: c.body,
      createdAt: c.createdAt,
      author: { id: c.authorId, name: c.authorName, image: avatar(c.authorPhoto) },
      mine: c.authorId === actor.employeeId,
    })),
    events: events.map((e) => ({ ...e, meta: e.meta ?? {} })),
  };
}

export interface AssignTargets {
  canAssign: boolean;
  employees: { id: string; name: string; designation: string; image: string | null }[];
  teams: { id: string; name: string }[];
}

/** People and teams the actor may assign to (tasks.assign scope). */
export async function assignableTargets(actor: Actor): Promise<AssignTargets> {
  authorize(actor, "tasks.self");
  const scope = scopeOf(actor, "tasks.assign");
  if (!scope) return { canAssign: false, employees: [], teams: [] };
  const empWhere =
    scope === "org"
      ? eq(employees.status, "active")
      : and(eq(employees.status, "active"), inArray(employees.id, ids([...actor.teamScopeEmployeeIds])));
  const teamWhere = scope === "org" ? isNull(teams.archivedAt) : and(isNull(teams.archivedAt), inArray(teams.id, ids(actor.ledTeamIds)));
  const [emps, ts] = await Promise.all([
    db
      .select({ id: employees.id, name: employees.displayName, designation: employees.designation, photo: employees.photoFileId })
      .from(employees)
      .where(empWhere)
      .orderBy(asc(employees.displayName)),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(teamWhere).orderBy(asc(teams.name)),
  ]);
  return {
    canAssign: true,
    employees: emps.map((e) => ({ id: e.id, name: e.name, designation: e.designation, image: avatar(e.photo) })),
    teams: ts,
  };
}

/** Teams the actor belongs to (for filters on the Team view). */
export async function myTeams(actor: Actor): Promise<{ id: string; name: string }[]> {
  const all = [...new Set([...actor.teamIds, ...actor.ledTeamIds])];
  if (scopeOf(actor, "tasks.assign") === "org") {
    return db.select({ id: teams.id, name: teams.name }).from(teams).where(isNull(teams.archivedAt)).orderBy(asc(teams.name));
  }
  if (!all.length) return [];
  return db.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, all)).orderBy(asc(teams.name));
}

// ---------------------------------------------------------------- writes

async function recordEvent(
  tx: Tx,
  actor: Actor,
  itemId: string,
  kind: ActionItemEventKind,
  extra: { fromStatus?: ActionItemStatus | null; toStatus?: ActionItemStatus | null; meta?: Record<string, unknown> } = {},
) {
  await tx.insert(actionItemEvents).values({
    itemId,
    actorId: actor.kind === "user" ? actor.employeeId : null,
    kind,
    fromStatus: extra.fromStatus ?? null,
    toStatus: extra.toStatus ?? null,
    meta: extra.meta ?? {},
  });
  // NOTIF-05: lists and detail pages refetch through their authorized queries (id + kind only).
  await publish(tx, channels.tasks, { type: "task.changed", id: itemId, kind });
}

interface ResolvedAssignee {
  assigneeEmployeeId: string | null;
  assigneeTeamId: string | null;
  isPersonal: boolean;
  /** Employees to notify about the assignment. */
  notifyIds: string[];
  label: string;
}

async function resolveAssignee(actor: Actor, input: AssigneeInput, conn: DbOrTx): Promise<ResolvedAssignee> {
  if (input.type === "self" || (input.type === "employee" && input.employeeId === actor.employeeId)) {
    return { assigneeEmployeeId: actor.employeeId, assigneeTeamId: null, isPersonal: true, notifyIds: [], label: "you" };
  }
  if (input.type === "employee") {
    if (!assignScopeCoversEmployee(actor, input.employeeId)) {
      throw new ForbiddenError("You can only assign items to people in your team.");
    }
    const [emp] = await conn
      .select({ id: employees.id, name: employees.displayName, status: employees.status })
      .from(employees)
      .where(eq(employees.id, input.employeeId))
      .limit(1);
    if (!emp || emp.status !== "active") throw new DomainError("That person isn’t an active employee.", { assignee: ["Pick an active employee"] });
    return { assigneeEmployeeId: emp.id, assigneeTeamId: null, isPersonal: false, notifyIds: [emp.id], label: emp.name };
  }
  if (!assignScopeCoversTeam(actor, input.teamId)) throw new ForbiddenError("You can only assign items to teams you lead.");
  const [team] = await conn.select({ id: teams.id, name: teams.name, archivedAt: teams.archivedAt }).from(teams).where(eq(teams.id, input.teamId)).limit(1);
  if (!team || team.archivedAt) throw new DomainError("That team doesn’t exist or is archived.", { assignee: ["Pick an active team"] });
  const members = await conn
    .select({ id: teamMemberships.employeeId })
    .from(teamMemberships)
    .innerJoin(employees, eq(employees.id, teamMemberships.employeeId))
    .where(and(eq(teamMemberships.teamId, team.id), isNull(teamMemberships.leftAt), eq(employees.status, "active")));
  return { assigneeEmployeeId: null, assigneeTeamId: team.id, isPersonal: false, notifyIds: members.map((m) => m.id), label: team.name };
}

function dueText(dueDate: string | null | undefined) {
  if (!dueDate) return "";
  const d = new Date(`${dueDate}T12:00:00Z`);
  return ` · due ${new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(d)}`;
}

/** TASK-01 (personal) and TASK-02 (assign to a person or team; assignees notified). */
export async function createItem(
  actor: Actor,
  raw: z.input<typeof createItemSchema>,
  /** Run inside the caller's transaction (My space "Move to Action items" claims the to-do in the same one). */
  opts: { tx?: DbOrTx } = {},
): Promise<{ id: string }> {
  assertWritable(actor);
  authorize(actor, "tasks.self");
  const input = createItemSchema.parse(raw);
  const link = input.link ? parseLinkTarget(input.link) : null;
  if (input.link && !link) {
    throw new DomainError("That link isn’t a project, spec or requirement in the portal.", { link: ["Paste a portal link to a project, spec or requirement"] });
  }
  return (opts.tx ?? db).transaction(async (tx) => {
    const who = await resolveAssignee(actor, input.assignee, tx);
    const [item] = await tx
      .insert(actionItems)
      .values({
        title: input.title,
        description: input.description,
        priority: input.priority,
        dueDate: input.dueDate ?? null,
        creatorId: actor.employeeId,
        assigneeEmployeeId: who.assigneeEmployeeId,
        assigneeTeamId: who.assigneeTeamId,
        isPersonal: who.isPersonal,
      })
      .returning({ id: actionItems.id });
    await recordEvent(tx, actor, item.id, "created", {
      toStatus: "todo",
      meta: { assigneeEmployeeId: who.assigneeEmployeeId, assigneeTeamId: who.assigneeTeamId },
    });
    if (link) {
      await tx.insert(actionItemLinks).values({ itemId: item.id, ...link, label: defaultLinkLabel(link), createdById: actor.employeeId });
      await recordEvent(tx, actor, item.id, "linked", { meta: { entityType: link.entityType, entityId: link.entityId } });
    }
    if (!who.isPersonal) {
      await audit(
        actor,
        "tasks.assign",
        { type: "action_item", id: item.id },
        { assigneeEmployeeId: who.assigneeEmployeeId, assigneeTeamId: who.assigneeTeamId },
        { tx },
      );
      await notify(
        {
          to: who.notifyIds,
          type: "tasks.assigned",
          title: who.assigneeTeamId ? `${actor.name} assigned a task to ${who.label}` : `${actor.name} assigned you a task`,
          body: `${input.title}${dueText(input.dueDate)}`,
          href: `/tasks/${item.id}`,
          entity: { type: "action_item", id: item.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    return { id: item.id };
  });
}

export async function updateItem(actor: Actor, raw: z.input<typeof updateItemSchema>): Promise<void> {
  assertWritable(actor);
  const input = updateItemSchema.parse(raw);
  await db.transaction(async (tx) => {
    const row = await requireVisible(actor, input.id, tx);
    if (!canManageItem(actor, row)) throw new ForbiddenError("Only the person who created this item or their lead can edit it.");
    const patch: Partial<typeof actionItems.$inferInsert> = {};
    if (input.title !== undefined && input.title !== row.title) patch.title = input.title;
    if (input.description !== undefined && (input.description || null) !== row.description) patch.description = input.description || null;
    if (input.priority !== undefined && input.priority !== row.priority) patch.priority = input.priority;
    if (input.dueDate !== undefined && input.dueDate !== row.dueDate) patch.dueDate = input.dueDate;
    const fields = Object.keys(patch);
    if (!fields.length) return;
    await tx.update(actionItems).set(patch).where(eq(actionItems.id, row.id));
    await recordEvent(tx, actor, row.id, "updated", { meta: { fields } });
  });
}

/** Status change (assignee, team member, creator or assigner). Emits `tasks.item.status_changed`. */
export async function setStatus(actor: Actor, raw: z.input<typeof setStatusSchema>): Promise<void> {
  assertWritable(actor);
  const input = setStatusSchema.parse(raw);
  await db.transaction(async (tx) => {
    const row = await requireVisible(actor, input.id, tx);
    if (!canWorkOnItem(actor, row)) throw new ForbiddenError("You can’t change the status of this item.");
    if (row.status === input.status && (input.status !== "blocked" || row.blockedReason === input.blockedReason)) return;
    const now = new Date();
    const patch: Partial<typeof actionItems.$inferInsert> = { status: input.status };
    patch.blockedReason = input.status === "blocked" ? (input.blockedReason ?? null) : null;
    if (input.status === "in_progress" && !row.startedAt) patch.startedAt = now;
    if (input.status === "done") {
      patch.completedAt = now;
      patch.completedById = actor.employeeId;
    } else if (row.status === "done") {
      patch.completedAt = null;
      patch.completedById = null;
    }
    // A team item worked on by a member becomes theirs (claimed) so "My items" stays truthful.
    if (row.assigneeTeamId && !row.assigneeEmployeeId && actor.teamIds.includes(row.assigneeTeamId) && input.status !== "todo") {
      patch.assigneeEmployeeId = actor.employeeId;
    }
    await tx.update(actionItems).set(patch).where(eq(actionItems.id, row.id));
    await recordEvent(tx, actor, row.id, "status_changed", {
      fromStatus: row.status,
      toStatus: input.status,
      meta: input.status === "blocked" ? { hasReason: true } : {},
    });
    await jobQueue.emit("tasks.item.status_changed", { itemId: row.id, from: row.status, to: input.status }, { tx });
    if ((input.status === "done" || input.status === "blocked") && row.creatorId !== actor.employeeId && !row.isPersonal) {
      await notify(
        {
          to: [row.creatorId],
          type: "tasks.status_changed",
          title: input.status === "done" ? `${actor.name} completed “${row.title}”` : `${actor.name} is blocked on “${row.title}”`,
          body: input.status === "blocked" ? input.blockedReason : undefined,
          href: `/tasks/${row.id}`,
          entity: { type: "action_item", id: row.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
  });
}

/** Reassign to a person or team (manage rights + assign scope over the new target). */
export async function reassignItem(actor: Actor, raw: z.input<typeof reassignSchema>): Promise<void> {
  assertWritable(actor);
  const input = reassignSchema.parse(raw);
  await db.transaction(async (tx) => {
    const row = await requireVisible(actor, input.id, tx);
    if (!canManageItem(actor, row)) throw new ForbiddenError("Only the person who created this item or their lead can reassign it.");
    if (row.isPersonal && input.assignee.type !== "self") {
      authorize(actor, "tasks.assign", undefined, "You can’t assign items to others.");
    }
    const who = await resolveAssignee(actor, input.assignee, tx);
    // A personal item handed to someone else stops being private; never the other way for another's item.
    const isPersonal = who.isPersonal && row.creatorId === actor.employeeId;
    await tx
      .update(actionItems)
      .set({ assigneeEmployeeId: who.assigneeEmployeeId, assigneeTeamId: who.assigneeTeamId, isPersonal })
      .where(eq(actionItems.id, row.id));
    await recordEvent(tx, actor, row.id, "assigned", {
      meta: { assigneeEmployeeId: who.assigneeEmployeeId, assigneeTeamId: who.assigneeTeamId },
    });
    await audit(
      actor,
      "tasks.reassign",
      { type: "action_item", id: row.id },
      { from: { assigneeEmployeeId: row.assigneeEmployeeId, assigneeTeamId: row.assigneeTeamId }, to: { assigneeEmployeeId: who.assigneeEmployeeId, assigneeTeamId: who.assigneeTeamId } },
      { tx },
    );
    if (who.notifyIds.length) {
      await notify(
        {
          to: who.notifyIds,
          type: "tasks.assigned",
          title: who.assigneeTeamId ? `${actor.name} assigned a task to ${who.label}` : `${actor.name} assigned you a task`,
          body: `${row.title}${dueText(row.dueDate)}`,
          href: `/tasks/${row.id}`,
          entity: { type: "action_item", id: row.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
  });
}

/** A member takes an unclaimed team item. */
export async function claimItem(actor: Actor, id: string): Promise<void> {
  assertWritable(actor);
  authorize(actor, "tasks.self");
  await db.transaction(async (tx) => {
    const row = await requireVisible(actor, id, tx);
    if (!canClaimItem(actor, row)) throw new ForbiddenError("Only members of the assigned team can take this item.");
    await tx.update(actionItems).set({ assigneeEmployeeId: actor.employeeId }).where(eq(actionItems.id, row.id));
    await recordEvent(tx, actor, row.id, "claimed", { meta: { previousAssigneeId: row.assigneeEmployeeId } });
  });
}

/** Soft delete (creator or assigner in scope). History stays in the append-only event log. */
export async function deleteItem(actor: Actor, id: string): Promise<void> {
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const row = await requireVisible(actor, id, tx);
    if (!canManageItem(actor, row)) throw new ForbiddenError("Only the person who created this item or their lead can delete it.");
    await tx.update(actionItems).set({ deletedAt: new Date(), deletedById: actor.employeeId }).where(eq(actionItems.id, row.id));
    await recordEvent(tx, actor, row.id, "deleted");
    await audit(actor, "tasks.delete", { type: "action_item", id: row.id }, { personal: row.isPersonal }, { tx });
  });
}

/** TASK-03: comments (anyone who can work on the item). Notifies the other people involved. */
export async function addComment(actor: Actor, raw: z.input<typeof commentSchema>): Promise<{ id: string }> {
  assertWritable(actor);
  const input = commentSchema.parse(raw);
  return db.transaction(async (tx) => {
    const row = await requireVisible(actor, input.itemId, tx);
    if (!canWorkOnItem(actor, row)) throw new ForbiddenError("You can’t comment on this item.");
    const [c] = await tx.insert(actionItemComments).values({ itemId: row.id, authorId: actor.employeeId, body: input.body }).returning({ id: actionItemComments.id });
    await recordEvent(tx, actor, row.id, "commented", { meta: { commentId: c.id } });
    const previous = await tx
      .selectDistinct({ id: actionItemComments.authorId })
      .from(actionItemComments)
      .where(and(eq(actionItemComments.itemId, row.id), isNull(actionItemComments.deletedAt)));
    const to = [row.creatorId, row.assigneeEmployeeId, ...previous.map((p) => p.id)].filter((x): x is string => !!x);
    await notify(
      {
        to,
        type: "tasks.commented",
        title: `${actor.name} commented on “${row.title}”`,
        body: input.body.length > 140 ? `${input.body.slice(0, 137)}…` : input.body,
        href: `/tasks/${row.id}#comments`,
        entity: { type: "action_item", id: row.id },
        actorId: actor.employeeId,
      },
      tx,
    );
    return { id: c.id };
  });
}

export async function deleteComment(actor: Actor, commentId: string): Promise<void> {
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(actionItemComments).where(and(eq(actionItemComments.id, commentId), isNull(actionItemComments.deletedAt))).limit(1);
    if (!c) throw new NotFoundError("That comment no longer exists.");
    const row = await requireVisible(actor, c.itemId, tx);
    if (c.authorId !== actor.employeeId && !canManageItem(actor, row)) throw new ForbiddenError("You can only delete your own comments.");
    await tx.update(actionItemComments).set({ deletedAt: new Date() }).where(eq(actionItemComments.id, c.id));
    await publish(tx, channels.tasks, { type: "task.changed", id: row.id, kind: "comment_deleted" });
  });
}

function defaultLinkLabel(t: LinkTarget): string {
  const short = (s: string) => (s.length > 12 ? `${s.slice(0, 8)}…` : s);
  if (t.entityType === "requirement") return t.refKey ?? "Requirement";
  if (t.entityType === "spec") return `Spec ${short(t.entityId)}`;
  return `Project ${short(t.entityId)}`;
}

/** TASK-03: link to a client project, spec or requirement (typed reference; target owned by ENGINE/SPECS). */
export async function addLink(actor: Actor, raw: z.input<typeof addLinkSchema>): Promise<{ id: string }> {
  assertWritable(actor);
  const input = addLinkSchema.parse(raw);
  let target: LinkTarget | null = input.url ? parseLinkTarget(input.url) : null;
  if (!target && input.entityType && input.entityId) {
    const refKey = input.refKey ? normaliseRequirementKey(input.refKey) : null;
    if (input.entityType === "requirement" && !refKey) throw new DomainError("Enter a requirement key like REQ-ORD-014.", { refKey: ["Use a key like REQ-ORD-014"] });
    if (input.entityType !== "project" && !input.projectId) throw new DomainError("Specs and requirements need their project.", { projectId: ["Enter the project"] });
    target = {
      entityType: input.entityType,
      entityId: input.entityId,
      projectId: input.entityType === "project" ? input.entityId : (input.projectId ?? null),
      refKey: input.entityType === "requirement" ? refKey : null,
    };
  }
  if (!target) throw new DomainError("Paste a portal link to a client project, spec or requirement.", { url: ["That isn’t a project, spec or requirement link"] });
  const t = target;
  return db.transaction(async (tx) => {
    const row = await requireVisible(actor, input.itemId, tx);
    if (!canWorkOnItem(actor, row)) throw new ForbiddenError("You can’t add links to this item.");
    const [dupe] = await tx
      .select({ id: actionItemLinks.id })
      .from(actionItemLinks)
      .where(
        and(
          eq(actionItemLinks.itemId, row.id),
          eq(actionItemLinks.entityType, t.entityType),
          eq(actionItemLinks.entityId, t.entityId),
          t.refKey ? eq(actionItemLinks.refKey, t.refKey) : isNull(actionItemLinks.refKey),
        ),
      )
      .limit(1);
    if (dupe) return { id: dupe.id };
    const [l] = await tx
      .insert(actionItemLinks)
      .values({ itemId: row.id, ...t, label: input.label || defaultLinkLabel(t), createdById: actor.employeeId })
      .returning({ id: actionItemLinks.id });
    await recordEvent(tx, actor, row.id, "linked", { meta: { entityType: t.entityType, entityId: t.entityId, refKey: t.refKey } });
    return { id: l.id };
  });
}

export async function removeLink(actor: Actor, linkId: string): Promise<void> {
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [l] = await tx.select().from(actionItemLinks).where(eq(actionItemLinks.id, linkId)).limit(1);
    if (!l) throw new NotFoundError("That link no longer exists.");
    const row = await requireVisible(actor, l.itemId, tx);
    if (!canWorkOnItem(actor, row)) throw new ForbiddenError("You can’t remove links from this item.");
    await tx.delete(actionItemLinks).where(eq(actionItemLinks.id, l.id));
    await recordEvent(tx, actor, row.id, "unlinked", { meta: { entityType: l.entityType, entityId: l.entityId } });
  });
}

/** Items linked to an engine entity (for ENGINE/SPECS pages to show "work on this"). */
export async function itemsLinkedTo(actor: Actor, entityType: ActionItemLinkType, entityId: string): Promise<ActionItemSummary[]> {
  authorize(actor, "tasks.self");
  const today = todayIn(actor.timezone);
  const rows = await selectSummaries()
    .where(
      and(
        visibleTo(actor),
        sql`exists (select 1 from ${actionItemLinks} l where l.item_id = ${ITEM_ID} and l.entity_type = ${entityType} and l.entity_id = ${entityId})`,
      ),
    )
    .orderBy(...orderBy(today))
    .limit(100);
  return rows.map((r) => toSummary(actor, r, today));
}

// ---------------------------------------------------------------- dashboard + EOD prefill

export interface MyItemsDigest {
  open: number;
  overdue: number;
  dueToday: number;
  blocked: number;
  top: ActionItemSummary[];
}

export async function myItemsDigest(actor: Actor, limit = 5): Promise<MyItemsDigest> {
  authorize(actor, "tasks.self");
  const today = todayIn(actor.timezone);
  const where = and(visibleTo(actor), viewPredicate(actor, "mine"), inArray(actionItems.status, OPEN));
  const [[counts], rows] = await Promise.all([
    db
      .select({
        open: sql<number>`count(*)::int`,
        overdue: sql<number>`count(*) filter (where ${actionItems.dueDate} < ${today}::date)::int`,
        dueToday: sql<number>`count(*) filter (where ${actionItems.dueDate} = ${today}::date)::int`,
        blocked: sql<number>`count(*) filter (where ${actionItems.status} = 'blocked')::int`,
      })
      .from(actionItems)
      .where(where),
    selectSummaries()
      .where(where)
      .orderBy(...orderBy(today))
      .limit(limit),
  ]);
  return {
    open: counts?.open ?? 0,
    overdue: counts?.overdue ?? 0,
    dueToday: counts?.dueToday ?? 0,
    blocked: counts?.blocked ?? 0,
    top: rows.map((r) => toSummary(actor, r, today)),
  };
}

export interface TeamItemsDigest {
  open: number;
  overdue: number;
  blocked: number;
  overdueItems: ActionItemSummary[];
}

/** Overdue / blocked assigned items in the actor's assign scope (lead & manager widget). */
export async function teamItemsDigest(actor: Actor, limit = 5): Promise<TeamItemsDigest> {
  authorize(actor, "tasks.assign");
  const today = todayIn(actor.timezone);
  const where = and(visibleTo(actor), viewPredicate(actor, "team"), inArray(actionItems.status, OPEN));
  const [[counts], rows] = await Promise.all([
    db
      .select({
        open: sql<number>`count(*)::int`,
        overdue: sql<number>`count(*) filter (where ${actionItems.dueDate} < ${today}::date)::int`,
        blocked: sql<number>`count(*) filter (where ${actionItems.status} = 'blocked')::int`,
      })
      .from(actionItems)
      .where(where),
    selectSummaries()
      .where(and(where, or(lt(actionItems.dueDate, today), eq(actionItems.status, "blocked"))))
      .orderBy(...orderBy(today))
      .limit(limit),
  ]);
  return { open: counts?.open ?? 0, overdue: counts?.overdue ?? 0, blocked: counts?.blocked ?? 0, overdueItems: rows.map((r) => toSummary(actor, r, today)) };
}

export interface DayActivity {
  /** Completed by the employee within the window. */
  done: { id: string; title: string }[];
  /** Currently in progress and assigned to the employee. */
  inProgress: { id: string; title: string; dueDate: string | null }[];
  /** Currently blocked and assigned to the employee (with reason). */
  blocked: { id: string; title: string; reason: string | null }[];
  /** Open items due on or before `planDate` (not already in progress), highest priority first. */
  upcoming: { id: string; title: string; dueDate: string | null; priority: ActionItemPriority }[];
}

/**
 * EOD prefill source (EOD-01): the actor's OWN action-item activity for a work-date window
 * [from, to). `planDate` is the next working date. Read-only; no other employee's data.
 */
export async function dayActivityFor(actor: Actor, window: { from: Date; to: Date; planDate: string }): Promise<DayActivity> {
  authorize(actor, "tasks.self");
  const me = actor.employeeId;
  const mine = and(isNull(actionItems.deletedAt), or(eq(actionItems.assigneeEmployeeId, me), and(eq(actionItems.creatorId, me), eq(actionItems.isPersonal, true))));
  const [done, inProgress, blocked, upcoming] = await Promise.all([
    db
      .selectDistinct({ id: actionItems.id, title: actionItems.title, completedAt: actionItems.completedAt })
      .from(actionItems)
      .where(
        and(
          isNull(actionItems.deletedAt),
          eq(actionItems.status, "done"),
          eq(actionItems.completedById, me),
          gte(actionItems.completedAt, window.from),
          lt(actionItems.completedAt, window.to),
        ),
      )
      .orderBy(asc(actionItems.completedAt))
      .limit(30),
    db
      .select({ id: actionItems.id, title: actionItems.title, dueDate: actionItems.dueDate })
      .from(actionItems)
      .where(and(mine, eq(actionItems.status, "in_progress")))
      .orderBy(sql`${actionItems.dueDate} asc nulls last`)
      .limit(20),
    db
      .select({ id: actionItems.id, title: actionItems.title, reason: actionItems.blockedReason })
      .from(actionItems)
      .where(and(mine, eq(actionItems.status, "blocked")))
      .limit(20),
    db
      .select({ id: actionItems.id, title: actionItems.title, dueDate: actionItems.dueDate, priority: actionItems.priority })
      .from(actionItems)
      .where(
        and(
          mine,
          eq(actionItems.status, "todo"),
          or(lte(actionItems.dueDate, window.planDate), inArray(actionItems.priority, ["urgent", "high"])),
        ),
      )
      .orderBy(sql`${actionItems.dueDate} asc nulls last`)
      .limit(20),
  ]);
  upcoming.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]);
  return {
    done: done.map(({ id, title }) => ({ id, title })),
    inProgress,
    blocked,
    upcoming: upcoming.slice(0, 6),
  };
}

/** Titles of items by id, restricted to those the actor can see (EOD rendering). */
export async function visibleItemTitles(actor: Actor, itemIds: string[]): Promise<Map<string, { title: string; status: ActionItemStatus }>> {
  if (!itemIds.length) return new Map();
  const rows = await db
    .select({ id: actionItems.id, title: actionItems.title, status: actionItems.status })
    .from(actionItems)
    .where(and(inArray(actionItems.id, [...new Set(itemIds)]), visibleTo(actor)));
  return new Map(rows.map((r) => [r.id, { title: r.title, status: r.status }]));
}

/** Used by EOD to verify an item belongs to the actor before linking an EOD line to it. */
export async function ownItemIds(actor: Actor, itemIds: string[]): Promise<Set<string>> {
  if (!itemIds.length) return new Set();
  const rows = await db
    .select({ id: actionItems.id })
    .from(actionItems)
    .where(
      and(
        inArray(actionItems.id, [...new Set(itemIds)]),
        isNull(actionItems.deletedAt),
        or(eq(actionItems.assigneeEmployeeId, actor.employeeId), eq(actionItems.creatorId, actor.employeeId), eq(actionItems.completedById, actor.employeeId)),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

