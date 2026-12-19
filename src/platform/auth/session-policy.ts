/**
 * Session lifetime policy (PITFALLS A4) for payroll and HR data:
 *  - idle timeout: a session unused for SESSION_IDLE_SECONDS expires (Better Auth
 *    `expiresIn`; activity slides it forward at most once per SESSION_UPDATE_AGE_SECONDS);
 *  - absolute lifetime: whatever the activity, a session older than
 *    SESSION_ABSOLUTE_LIFETIME_MS is refused and deleted (`getActor`, stream revalidation),
 *    because Better Auth's sliding refresh alone would keep an active session alive forever.
 * Pure: no server imports, unit-tested with a fixed clock.
 */
export const SESSION_IDLE_SECONDS = 60 * 60 * 24;
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60;
export const SESSION_ABSOLUTE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** True when a session created at `createdAt` has outlived the absolute lifetime. */
export function sessionPastAbsoluteLifetime(createdAt: Date | string | number, now: Date = new Date()): boolean {
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created)) return true;
  return now.getTime() - created >= SESSION_ABSOLUTE_LIFETIME_MS;
}
