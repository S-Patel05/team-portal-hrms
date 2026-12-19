import { index, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk } from "../db/columns";

/**
 * Append-only audit log (RBAC-05, PITFALLS H3). UPDATE/DELETE blocked by trigger.
 * `meta` holds ids and field NAMES only — never salaries, prices or secrets.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: pk(),
    occurredAt: createdAt(),
    actorType: text("actor_type").notNull(), // user | system | job | share_link
    actorEmployeeId: uuid("actor_employee_id"),
    actorName: text("actor_name"),
    /** Set when the actor is acting via "view as" (RBAC-06) or a delegation (PLAT-04). */
    onBehalfOfEmployeeId: uuid("on_behalf_of_employee_id"),
    impersonatorEmployeeId: uuid("impersonator_employee_id"),
    action: text("action").notNull(), // e.g. "employee.update", "pricing.view"
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    outcome: text("outcome").notNull().default("success"), // success | denied | failure
    sensitivity: text("sensitivity").notNull().default("normal"), // normal | sensitive
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    requestId: text("request_id"),
  },
  (t) => [
    index("audit_log_occurred_idx").on(t.occurredAt),
    index("audit_log_actor_idx").on(t.actorEmployeeId, t.occurredAt),
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    index("audit_log_action_idx").on(t.action),
  ],
);
