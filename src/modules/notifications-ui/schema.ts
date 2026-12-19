/**
 * Module "notifications-ui" — owner: PEOPLE.
 * Drizzle tables for this module. Use RELATIVE imports (drizzle-kit loads this file),
 * e.g. `import { pk, timestamps } from "../../platform/db/columns";`.
 * Re-exported from `src/platform/db/schema.ts`.
 */
import { boolean, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

/** Per-person interface preferences that follow the person across devices (DIRECTION-V2 §5). */
export const uiPreferences = pgTable("ui_preferences", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  /** "light" | "dark" | "system". */
  theme: text("theme").notNull().default("light"),
  updatedAt: updatedAt(),
});

/**
 * Keyboard shortcut switches per person (KEY-03). Private to the person: no admin view reads it.
 * Kept apart from `ui_preferences` so saving a switch never pins a theme the person didn't choose.
 */
export const shortcutSettings = pgTable("shortcut_settings", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  /** WCAG 2.2 SC 2.1.4: letter, number and symbol shortcuts (incl. sequences like G then T). */
  singleKey: boolean("single_key").notNull().default(true),
  /** Keycaps in the command bar, tooltips and menus. */
  hints: boolean("hints").notNull().default(true),
  updatedAt: updatedAt(),
});

/**
 * Keyboard shortcut overrides per person (KEY-02): one row per CHANGED action, holding its
 * bindings in the portable text form ("Mod+K", "G T"); an empty list means "no shortcut".
 * Unchanged actions have no row, so improved defaults reach everyone automatically.
 */
export const shortcutOverrides = pgTable(
  "shortcut_overrides",
  {
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    actionId: text("action_id").notNull(),
    bindings: jsonb("bindings").$type<string[]>().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.actionId] })],
);
