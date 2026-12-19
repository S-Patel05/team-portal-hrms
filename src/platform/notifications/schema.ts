import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../db/columns";
import { employees } from "../../modules/org/schema";

export type EmailStatus = "none" | "scheduled" | "sending" | "sent" | "logged" | "failed" | "muted" | "skipped";

/** In-app inbox rows (PLAT-01). Email delivery state lives on the same row. */
export const notifications = pgTable(
  "notifications",
  {
    id: pk(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href"),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    actorId: uuid("actor_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    readAt: tstz("read_at"),
    archivedAt: tstz("archived_at"),
    /**
     * none: no email wanted · scheduled: queued · sending: claimed by a worker (send in flight)
     * sent / logged / failed (logged is also set at creation when the development email guard
     * would not deliver it) · muted: category muted · skipped: recipient no longer active, or
     * created while notification emails were disabled (seeding).
     */
    emailStatus: text("email_status").$type<EmailStatus>().notNull().default("none"),
    /** When the email is due; set to the claim time when a worker starts sending. */
    emailScheduledFor: tstz("email_scheduled_for"),
    emailedAt: tstz("emailed_at"),
    dedupeKey: text("dedupe_key"),
  },
  (t) => [
    index("notifications_recipient_idx").on(t.recipientId, t.createdAt),
    index("notifications_unread_idx").on(t.recipientId).where(sql`${t.readAt} IS NULL`),
    uniqueIndex("notifications_dedupe_uq").on(t.recipientId, t.dedupeKey).where(sql`${t.dedupeKey} IS NOT NULL`),
  ],
);

/** Per-category channel preferences (PLAT-02). Missing row = category defaults. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    inApp: boolean("in_app").notNull().default(true),
    email: boolean("email").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("notification_prefs_uq").on(t.employeeId, t.category)],
);

/**
 * Web Push subscriptions (NOTIF-03): one row per browser/device the employee opted in on.
 * Deleting the row is the per-device opt-out. `endpoint` is the push service URL the browser
 * gave us (checked against known push services before it is stored); `p256dh`/`auth` are the
 * browser's public encryption material. Payloads sent to it carry the notification id and type
 * only; the service worker fetches the text over the signed-in session.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** "Chrome on macOS": shown in Settings so a person can tell their devices apart. */
    label: text("label").notNull().default("This browser"),
    createdAt: createdAt(),
    lastSeenAt: tstz("last_seen_at").notNull().defaultNow(),
    lastSuccessAt: tstz("last_success_at"),
    lastFailureAt: tstz("last_failure_at"),
    failureCount: integer("failure_count").notNull().default(0),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_employee_idx").on(t.employeeId)],
);
