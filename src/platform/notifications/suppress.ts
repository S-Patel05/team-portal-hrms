import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Scoped switch that turns off the EMAIL channel of `notify()` for everything awaited inside
 * `fn` (in-app notifications are still created). Used by the seed runner: seeded approvals,
 * payroll runs and comments must never mail the seeded people, some of whom have real
 * company addresses. Emails that would have been scheduled are stored as `skipped`, and no
 * `notifications.send-email` job is enqueued.
 */
const storage = new AsyncLocalStorage<{ reason: string }>();

export function withNotificationEmailsDisabled<T>(reason: string, fn: () => Promise<T>): Promise<T> {
  return storage.run({ reason }, fn);
}

/** The active reason when notification emails are disabled for the current async context. */
export function notificationEmailsDisabled(): string | null {
  return storage.getStore()?.reason ?? null;
}
