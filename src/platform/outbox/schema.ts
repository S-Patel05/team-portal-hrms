import { index, integer, jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../db/columns";

/**
 * Transactional outbox. Rows are written in the same transaction as the state change
 * (`enqueueJob(tx, …)` / `publishEvent(tx, …)`); the worker dispatcher moves them into
 * pg-boss. Payloads carry ids only — no pricing, salaries, or secrets.
 */
export const outbox = pgTable(
  "outbox",
  {
    id: pk(),
    kind: text("kind").$type<"job" | "event">().notNull(),
    name: text("name").notNull(), // job queue name, or event topic
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    availableAt: tstz("available_at").notNull().defaultNow(),
    singletonKey: text("singleton_key"),
    createdAt: createdAt(),
    dispatchedAt: tstz("dispatched_at"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [index("outbox_pending_idx").on(t.dispatchedAt, t.availableAt)],
);
