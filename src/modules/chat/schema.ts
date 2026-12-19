/**
 * Module "chat" (team chat, CHAT-01..08). Drizzle tables. RELATIVE imports only
 * (drizzle-kit loads this file).
 *
 * - `chat_channels`: one row per conversation. Exactly one subject per kind: a client
 *   project, an action item (the item's discussion thread), a team, or a direct message
 *   between two people (`dm_key` = the two employee ids, sorted, joined by ":").
 *   Who may read a channel is DERIVED from the subject (project members, the item's people,
 *   team members, the DM's two participants) in `policy.ts`; it is never stored here.
 * - `chat_channel_members`: per-person state for a channel: last read position (unread
 *   counts), follow (task-thread watchers) and mute. A row grants nothing on its own except
 *   for a DM's participants and a task thread's watchers, who are still re-checked against
 *   the subject on every read.
 * - `chat_messages`: body is plain text with mention tokens `<@employee-uuid>` and a small
 *   markdown subset (rendered client-side as React text nodes, never as HTML).
 *   Full-text search uses an expression GIN index on `to_tsvector('english', body)`.
 * - `chat_attachments`: message ↔ private file (storage port, owner kind "chat.attachment").
 * - `chat_reactions`: one row per (message, person, emoji).
 */
import { sql } from "drizzle-orm";
import { boolean, check, index, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../../platform/db/columns";
import { files } from "../../platform/storage/schema";
import { employees, teams } from "../org/schema";
import { projects } from "../clients/schema";
import { actionItems } from "../tasks/schema";

export const CHAT_CHANNEL_KINDS = ["project", "task", "team", "dm"] as const;
export type ChatChannelKind = (typeof CHAT_CHANNEL_KINDS)[number];

export const CHAT_MEMBER_ROLES = ["participant", "watcher", "reader"] as const;
export type ChatMemberRole = (typeof CHAT_MEMBER_ROLES)[number];

export const chatChannelKindEnum = pgEnum("chat_channel_kind", CHAT_CHANNEL_KINDS);
export const chatMemberRoleEnum = pgEnum("chat_member_role", CHAT_MEMBER_ROLES);

export const chatChannels = pgTable(
  "chat_channels",
  {
    id: pk(),
    kind: chatChannelKindEnum("kind").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => actionItems.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    /** DMs only: "<smaller uuid>:<larger uuid>". */
    dmKey: text("dm_key"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    lastMessageAt: tstz("last_message_at"),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "chat_channels_one_subject",
      sql`(${t.kind} = 'project' AND ${t.projectId} IS NOT NULL AND ${t.taskId} IS NULL AND ${t.teamId} IS NULL AND ${t.dmKey} IS NULL)
       OR (${t.kind} = 'task' AND ${t.taskId} IS NOT NULL AND ${t.projectId} IS NULL AND ${t.teamId} IS NULL AND ${t.dmKey} IS NULL)
       OR (${t.kind} = 'team' AND ${t.teamId} IS NOT NULL AND ${t.projectId} IS NULL AND ${t.taskId} IS NULL AND ${t.dmKey} IS NULL)
       OR (${t.kind} = 'dm' AND ${t.dmKey} IS NOT NULL AND ${t.projectId} IS NULL AND ${t.taskId} IS NULL AND ${t.teamId} IS NULL)`,
    ),
    uniqueIndex("chat_channels_project_uq").on(t.projectId).where(sql`${t.projectId} IS NOT NULL`),
    uniqueIndex("chat_channels_task_uq").on(t.taskId).where(sql`${t.taskId} IS NOT NULL`),
    uniqueIndex("chat_channels_team_uq").on(t.teamId).where(sql`${t.teamId} IS NOT NULL`),
    uniqueIndex("chat_channels_dm_uq").on(t.dmKey).where(sql`${t.dmKey} IS NOT NULL`),
    index("chat_channels_last_message_idx").on(t.lastMessageAt),
  ],
);

export const chatChannelMembers = pgTable(
  "chat_channel_members",
  {
    channelId: uuid("channel_id")
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** participant = DM party; watcher = follows a task thread; reader = has opened the channel. */
    role: chatMemberRoleEnum("role").notNull().default("reader"),
    lastReadAt: tstz("last_read_at"),
    muted: boolean("muted").notNull().default(false),
    joinedAt: tstz("joined_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.employeeId] }), index("chat_channel_members_employee_idx").on(t.employeeId)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: pk(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    /** Employee ids mentioned with `<@id>` and validated against the channel's audience. */
    mentions: uuid("mentions").array().notNull().default(sql`'{}'::uuid[]`),
    editedAt: tstz("edited_at"),
    deletedAt: tstz("deleted_at"),
    deletedById: uuid("deleted_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    check("chat_messages_body_len", sql`char_length(${t.body}) <= 4000`),
    index("chat_messages_channel_created_idx").on(t.channelId, t.createdAt),
    index("chat_messages_author_idx").on(t.authorId),
    index("chat_messages_search_idx").using("gin", sql`to_tsvector('english', ${t.body})`),
  ],
);

export const chatAttachments = pgTable(
  "chat_attachments",
  {
    id: pk(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("chat_attachments_file_uq").on(t.fileId), index("chat_attachments_message_idx").on(t.messageId)],
);

export const chatReactions = pgTable(
  "chat_reactions",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.employeeId, t.emoji] }), check("chat_reactions_emoji_len", sql`char_length(${t.emoji}) between 1 and 16`)],
);

export type ChatChannelRow = typeof chatChannels.$inferSelect;
export type TeamChatMessageRow = typeof chatMessages.$inferSelect;
