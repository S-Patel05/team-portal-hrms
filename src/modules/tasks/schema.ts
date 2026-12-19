/**
 * Module "tasks" (action items) — owner: WORK. TASK-01..04.
 * Drizzle tables. RELATIVE imports only (drizzle-kit loads this file).
 *
 * - `action_items`: one row per item. Personal items are assigned to their creator;
 *   assigned items target an employee and/or a team (CHECK: at least one). A team item
 *   may be "claimed" by a member (assignee_employee_id set while assignee_team_id stays).
 * - `action_item_events`: append-only activity (created, status, assignment, edits). EOD
 *   prefill reads "what changed today" from here, so it must never be rewritten.
 * - `action_item_comments`: discussion on an item.
 * - `action_item_links`: optional typed references to engine entities (client projects,
 *   specs, requirement keys). The target tables belong to other modules and may not exist
 *   yet, so we store entity type + id (+ project id for spec targets) and resolve hrefs.
 */
import { sql } from "drizzle-orm";
import { boolean, check, date, index, jsonb, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees, teams } from "../org/schema";

import { ACTION_ITEM_EVENT_KINDS, ACTION_ITEM_LINK_TYPES, ACTION_ITEM_PRIORITIES, ACTION_ITEM_STATUSES } from "./schema-constants";

export {
  ACTION_ITEM_EVENT_KINDS,
  ACTION_ITEM_LINK_TYPES,
  ACTION_ITEM_PRIORITIES,
  ACTION_ITEM_STATUSES,
  type ActionItemEventKind,
  type ActionItemLinkType,
  type ActionItemPriority,
  type ActionItemStatus,
} from "./schema-constants";

export const actionItemStatusEnum = pgEnum("action_item_status", ACTION_ITEM_STATUSES);
export const actionItemPriorityEnum = pgEnum("action_item_priority", ACTION_ITEM_PRIORITIES);
export const actionItemLinkTypeEnum = pgEnum("action_item_link_type", ACTION_ITEM_LINK_TYPES);
export const actionItemEventKindEnum = pgEnum("action_item_event_kind", ACTION_ITEM_EVENT_KINDS);

export const actionItems = pgTable(
  "action_items",
  {
    id: pk(),
    title: text("title").notNull(),
    description: text("description"),
    status: actionItemStatusEnum("status").notNull().default("todo"),
    priority: actionItemPriorityEnum("priority").notNull().default("medium"),
    /** Business date in the assignee's zone (no time component). */
    dueDate: date("due_date", { mode: "string" }),
    creatorId: uuid("creator_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    assigneeEmployeeId: uuid("assignee_employee_id").references(() => employees.id, { onDelete: "set null" }),
    assigneeTeamId: uuid("assignee_team_id").references(() => teams.id, { onDelete: "set null" }),
    /** True when the creator made it for themselves (TASK-01). Private to the owner. */
    isPersonal: boolean("is_personal").notNull().default(false),
    blockedReason: text("blocked_reason"),
    startedAt: tstz("started_at"),
    completedAt: tstz("completed_at"),
    completedById: uuid("completed_by_id").references(() => employees.id, { onDelete: "set null" }),
    deletedAt: tstz("deleted_at"),
    deletedById: uuid("deleted_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("action_items_has_assignee", sql`${t.assigneeEmployeeId} IS NOT NULL OR ${t.assigneeTeamId} IS NOT NULL OR ${t.deletedAt} IS NOT NULL`),
    check("action_items_title_len", sql`char_length(${t.title}) between 1 and 200`),
    index("action_items_assignee_idx").on(t.assigneeEmployeeId, t.status).where(sql`${t.deletedAt} IS NULL`),
    index("action_items_team_idx").on(t.assigneeTeamId, t.status).where(sql`${t.deletedAt} IS NULL`),
    index("action_items_creator_idx").on(t.creatorId).where(sql`${t.deletedAt} IS NULL`),
    index("action_items_due_idx").on(t.dueDate).where(sql`${t.deletedAt} IS NULL AND ${t.status} <> 'done'`),
  ],
);

export const actionItemEvents = pgTable(
  "action_item_events",
  {
    id: pk(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => actionItems.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => employees.id, { onDelete: "set null" }),
    kind: actionItemEventKindEnum("kind").notNull(),
    fromStatus: actionItemStatusEnum("from_status"),
    toStatus: actionItemStatusEnum("to_status"),
    /** Field names / ids only (e.g. {fields:["dueDate"], assigneeEmployeeId}). */
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    at: tstz("at").notNull().defaultNow(),
  },
  (t) => [index("action_item_events_item_idx").on(t.itemId, t.at), index("action_item_events_actor_at_idx").on(t.actorId, t.at)],
);

export const actionItemComments = pgTable(
  "action_item_comments",
  {
    id: pk(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => actionItems.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    editedAt: tstz("edited_at"),
    deletedAt: tstz("deleted_at"),
    createdAt: createdAt(),
  },
  (t) => [index("action_item_comments_item_idx").on(t.itemId, t.createdAt), check("action_item_comments_len", sql`char_length(${t.body}) between 1 and 4000`)],
);

export const actionItemLinks = pgTable(
  "action_item_links",
  {
    id: pk(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => actionItems.id, { onDelete: "cascade" }),
    entityType: actionItemLinkTypeEnum("entity_type").notNull(),
    /** Target id in its owning module (client project id, spec id). */
    entityId: text("entity_id").notNull(),
    /** Owning project for spec / requirement targets (drives the href). */
    projectId: text("project_id"),
    /** Requirement key for requirement targets, e.g. "REQ-ORD-014". */
    refKey: text("ref_key"),
    /** Human label captured at link time (target title may change later). */
    label: text("label").notNull(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("action_item_links_item_idx").on(t.itemId), index("action_item_links_target_idx").on(t.entityType, t.entityId)],
);
