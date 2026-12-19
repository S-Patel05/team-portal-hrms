import { sql } from "drizzle-orm";
import { date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../db/columns";
import { employees } from "../../modules/org/schema";

/**
 * Generic approvals kernel (PLAT-03/04). Modules register request types in
 * `src/modules/<m>/approvals.ts`; the kernel owns routing, delegation and decisions.
 */
export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: pk(),
    type: text("type").notNull(), // e.g. "leave.request"
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    requesterId: uuid("requester_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    summary: text("summary"),
    href: text("href"),
    status: text("status").$type<"pending" | "approved" | "rejected" | "cancelled">().notNull().default("pending"),
    currentStep: integer("current_step").notNull().default(0),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    decidedAt: tstz("decided_at"),
  },
  (t) => [
    index("approval_requests_status_idx").on(t.status, t.createdAt),
    index("approval_requests_subject_idx").on(t.subjectType, t.subjectId),
    uniqueIndex("approval_requests_pending_subject_uq")
      .on(t.type, t.subjectId)
      .where(sql`${t.status} = 'pending'`),
  ],
);

export const approvalSteps = pgTable(
  "approval_steps",
  {
    id: pk(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => approvalRequests.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    label: text("label").notNull(), // "Team Lead", "Manager"
    /** Any one of these employees may decide this step. */
    approverIds: uuid("approver_ids").array().notNull(),
    status: text("status").$type<"waiting" | "pending" | "approved" | "rejected" | "skipped" | "cancelled">().notNull().default("waiting"),
    decidedBy: uuid("decided_by").references(() => employees.id, { onDelete: "set null" }),
    /** When decided via delegation: the approver on whose behalf the delegate acted. */
    decidedOnBehalfOf: uuid("decided_on_behalf_of").references(() => employees.id, { onDelete: "set null" }),
    comment: text("comment"),
    decidedAt: tstz("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("approval_steps_request_idx_uq").on(t.requestId, t.stepIndex)],
);

export const approvalDelegations = pgTable(
  "approval_delegations",
  {
    id: pk(),
    delegatorId: uuid("delegator_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    delegateId: uuid("delegate_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    /** Null = all request types. */
    types: text("types").array(),
    reason: text("reason"),
    createdAt: createdAt(),
    revokedAt: tstz("revoked_at"),
  },
  (t) => [index("approval_delegations_delegate_idx").on(t.delegateId)],
);
