import { defineJob, defineSubscriber, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { logger } from "@/platform/logger";

/**
 * Module "presence" jobs + subscribers. Owner: ATTENDANCE.
 *
 * Leave → presence contract (PRES-03). LEAVE may either call `markOnLeave(tx, …)` /
 * `clearLeave(tx, …)` from `@/modules/presence/service` inside its approval transaction,
 * or publish outbox events with these payloads:
 *   topic "leave.approved":  { requestId, employeeId, startDate, endDate, halfDay?, label?, approverId?, days? }
 *     `days` ([{ date, portion }]) lets a multi-day request with a half first or last day
 *     keep those days as half days (refIds `<requestId>#start` / `#end`).
 *   topic "leave.cancelled" | "leave.revoked": { requestId }
 * Both paths are idempotent per request id.
 */
type LeaveApproved = {
  requestId?: string;
  id?: string;
  employeeId?: string;
  startDate?: string;
  endDate?: string;
  fromDate?: string;
  toDate?: string;
  halfDay?: boolean;
  label?: string | null;
  leaveTypeName?: string | null;
  approverId?: string | null;
  days?: { date: string; portion: "full" | "first_half" | "second_half" }[];
};

/** Leave windows for a request: half first/last days as their own half-day windows. */
export function leaveWindowsFor(refId: string, from: string, to: string, halfDay: boolean, days: LeaveApproved["days"]) {
  const sorted = [...(days ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (sorted.length < 2) return [{ refId, fromDate: from, toDate: to, halfDay }];
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const out: { refId: string; fromDate: string; toDate: string; halfDay: boolean }[] = [];
  const shift = (d: string, n: number) => {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  const startHalf = first.portion !== "full";
  const endHalf = last.portion !== "full";
  if (startHalf) out.push({ refId: `${refId}#start`, fromDate: first.date, toDate: first.date, halfDay: true });
  if (endHalf) out.push({ refId: `${refId}#end`, fromDate: last.date, toDate: last.date, halfDay: true });
  const midFrom = startHalf ? shift(first.date, 1) : from;
  const midTo = endHalf ? shift(last.date, -1) : to;
  if (midFrom <= midTo) out.push({ refId, fromDate: midFrom, toDate: midTo, halfDay: false });
  return out;
}

async function onLeaveApproved(payload: LeaveApproved) {
  const refId = payload.requestId ?? payload.id;
  const from = payload.startDate ?? payload.fromDate;
  const to = payload.endDate ?? payload.toDate ?? from;
  if (!refId || !payload.employeeId || !from || !to) {
    logger.warn({ keys: Object.keys(payload) }, "presence: leave.approved payload missing fields; ignored");
    return;
  }
  const { db } = await import("@/platform/db/client");
  const { markOnLeave } = await import("./service");
  const windows = leaveWindowsFor(refId, from, to, payload.halfDay ?? false, payload.days);
  await db.transaction(async (tx) => {
    for (const w of windows) {
      await markOnLeave(tx, {
        employeeId: payload.employeeId!,
        fromDate: w.fromDate,
        toDate: w.toDate,
        halfDay: w.halfDay,
        label: payload.label ?? payload.leaveTypeName ?? null,
        refId: w.refId,
        actorEmployeeId: payload.approverId ?? null,
      });
    }
  });
}

async function onLeaveCancelled(payload: { requestId?: string; id?: string }) {
  const refId = payload.requestId ?? payload.id;
  if (!refId) return;
  const { db } = await import("@/platform/db/client");
  const { clearLeave } = await import("./service");
  await clearLeave(db, { refId });
}

export const jobs: JobDefinition[] = [
  defineJob({
    name: "presence.expire",
    policy: "short", // keyed presence-expire:<employee>:<instant>
    // One-shot, scheduled at the status's expiry instant (PRES-02).
    retryLimit: 2,
    async handler(data) {
      const { expireStatuses } = await import("./service");
      await expireStatuses(new Date(), typeof data.employeeId === "string" ? data.employeeId : undefined);
    },
  }),
  defineJob({
    name: "presence.expire-sweep",
    // Backstop for missed one-shots: persist + broadcast every expired manual status.
    schedule: { cron: "* * * * *", tz: "UTC" },
    retryLimit: 0,
    async handler() {
      const { expireStatuses } = await import("./service");
      const n = await expireStatuses();
      if (n) logger.info({ n }, "presence statuses expired");
    },
  }),
];

export const subscribers: EventSubscriber[] = [
  defineSubscriber<LeaveApproved>({ name: "presence.on-leave-approved", topic: "leave.approved", handler: (e) => onLeaveApproved(e.payload) }),
  defineSubscriber<{ requestId?: string }>({ name: "presence.on-leave-cancelled", topic: "leave.cancelled", handler: (e) => onLeaveCancelled(e.payload) }),
  defineSubscriber<{ requestId?: string }>({ name: "presence.on-leave-revoked", topic: "leave.revoked", handler: (e) => onLeaveCancelled(e.payload) }),
];
