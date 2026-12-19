import { sql } from "drizzle-orm";
import { index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../db/columns";
import { employees } from "../../modules/org/schema";

/**
 * Per-user permission overrides on top of the role defaults (RBAC-02). `effect=grant`
 * adds a permission, `effect=revoke` removes a role default. Rows are never deleted:
 * revoking an override sets `revoked_at` (audited).
 */
export const permissionOverrides = pgTable(
  "permission_overrides",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
    effect: text("effect").$type<"grant" | "revoke">().notNull(),
    scope: text("scope").$type<"self" | "team" | "org">().notNull().default("org"),
    reason: text("reason").notNull(),
    grantedBy: uuid("granted_by").references(() => employees.id, { onDelete: "set null" }),
    expiresAt: tstz("expires_at"),
    createdAt: createdAt(),
    revokedAt: tstz("revoked_at"),
    revokedBy: uuid("revoked_by").references(() => employees.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("permission_overrides_active_uq")
      .on(t.employeeId, t.permission)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

/** Read-only "view as" sessions (RBAC-06), keyed by the Better Auth session id. */
export const viewAsSessions = pgTable(
  "view_as_sessions",
  {
    id: pk(),
    sessionId: uuid("session_id").notNull(),
    impersonatorId: uuid("impersonator_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    targetEmployeeId: uuid("target_employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    reason: text("reason"),
    startedAt: createdAt(),
    endedAt: tstz("ended_at"),
  },
  (t) => [
    uniqueIndex("view_as_active_uq").on(t.sessionId).where(sql`${t.endedAt} IS NULL`),
    index("view_as_impersonator_idx").on(t.impersonatorId),
  ],
);
