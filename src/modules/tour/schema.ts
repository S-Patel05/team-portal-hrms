/**
 * Module "tour" — the guided product tour (launch). Drizzle tables for this module. Use RELATIVE
 * imports (drizzle-kit loads this file). Re-exported from `src/platform/db/schema.ts`.
 */
import { integer, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

/**
 * Where each person is in each tour, so a tour resumes on any device and a finished tour is never
 * offered again. One row per person per tour. Private to the person: no admin view reads it.
 * `status`: "active" (running now) · "paused" (left part-way, resumes at `step`) · "done" ·
 * "dismissed" (said "Not now" to an offer; can still be started from Help or the command bar).
 */
export const tourProgress = pgTable(
  "tour_progress",
  {
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    tourId: text("tour_id").notNull(),
    status: text("status").notNull(),
    step: integer("step").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.tourId] })],
);
