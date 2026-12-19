/**
 * Module "clients" — owner: ENGINE.
 * Clients, their contacts, and client PROJECTS (the anchor every engine/spec/proposal
 * module hangs off). Other modules reference `projects.id`; authorize access through
 * `assertProjectAccess()` in `./service.ts`.
 */
import { boolean, date, index, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, timestamps, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";

export const clientStatusEnum = pgEnum("client_status", ["prospect", "active", "archived"]);
export const projectTypeEnum = pgEnum("project_type", ["new_build", "update_existing", "integration"]);
export const projectStatusEnum = pgEnum("project_status", [
  "intake",
  "discovery",
  "specification",
  "proposal",
  "delivery",
  "on_hold",
  "closed",
]);
export const projectMemberRoleEnum = pgEnum("project_member_role", ["owner", "member", "reviewer"]);

export const clients = pgTable(
  "clients",
  {
    id: pk(),
    name: text("name").notNull(),
    industry: text("industry"),
    website: text("website"),
    location: text("location"),
    status: clientStatusEnum("status").notNull().default("active"),
    notes: text("notes"),
    accountOwnerId: uuid("account_owner_id").references(() => employees.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    archivedAt: tstz("archived_at"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("clients_name_uq").on(t.name), index("clients_status_idx").on(t.status)],
);

export const clientContacts = pgTable(
  "client_contacts",
  {
    id: pk(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    title: text("title"),
    email: text("email"),
    phone: text("phone"),
    isPrimary: boolean("is_primary").notNull().default(false),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [index("client_contacts_client_idx").on(t.clientId)],
);

export const projects = pgTable(
  "projects",
  {
    id: pk(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    /** Short human key, e.g. "HVI-LEADS". Unique. */
    code: text("code").notNull(),
    type: projectTypeEnum("type").notNull(),
    status: projectStatusEnum("status").notNull().default("intake"),
    summary: text("summary"),
    deadline: date("deadline", { mode: "string" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    archivedAt: tstz("archived_at"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("projects_code_uq").on(t.code),
    index("projects_client_idx").on(t.clientId),
    index("projects_owner_idx").on(t.ownerId),
    index("projects_status_idx").on(t.status),
  ],
);

export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    role: projectMemberRoleEnum("role").notNull().default("member"),
    addedBy: uuid("added_by").references(() => employees.id, { onDelete: "set null" }),
    addedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.employeeId] }), index("project_members_employee_idx").on(t.employeeId)],
);

export type ClientRow = typeof clients.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectType = (typeof projectTypeEnum.enumValues)[number];
export type ProjectStatus = (typeof projectStatusEnum.enumValues)[number];
