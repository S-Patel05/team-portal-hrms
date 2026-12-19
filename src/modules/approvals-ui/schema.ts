/**
 * Module "approvals-ui" — owner: PEOPLE.
 * Drizzle tables for this module. Use RELATIVE imports (drizzle-kit loads this file),
 * e.g. `import { pk, timestamps } from "../../platform/db/columns";`.
 * Re-exported from `src/platform/db/schema.ts`.
 *
 * "Seen" receipts (V3-DECISIONS D2): when an approver opens a request at their step, the requester
 * sees "Seen by <name>" with the time. Nothing else is recorded (no read time, no scroll, no count).
 * Approvers can switch it off for themselves (`approval_seen_settings.share_seen = false`); while off,
 * nothing is written for them at all.
 */
import { boolean, index, pgTable, primaryKey, uuid } from "drizzle-orm/pg-core";
import { tstz, updatedAt } from "../../platform/db/columns";
import { approvalRequests } from "../../platform/approvals/schema";
import { employees } from "../org/schema";

export const approvalSeen = pgTable(
  "approval_seen",
  {
    requestId: uuid("request_id")
      .notNull()
      .references(() => approvalRequests.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** The first time this approver opened the request. Never updated afterwards. */
    seenAt: tstz("seen_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.employeeId] }), index("approval_seen_request_idx").on(t.requestId)],
);

export const approvalSeenSettings = pgTable("approval_seen_settings", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  /** false = this approver opted out: no Seen receipts are recorded or shown for them. */
  shareSeen: boolean("share_seen").notNull().default(true),
  updatedAt: updatedAt(),
});
