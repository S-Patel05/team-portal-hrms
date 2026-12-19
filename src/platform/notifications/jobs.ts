import "server-only";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../db/client";
import { audit } from "../audit";
import { auditLog } from "../audit/schema";
import { emailSettings, type EmailSettings } from "../env";
import { logger } from "../logger";
import { enqueueJob } from "../outbox";
import { nextOutsideQuietHours } from "../time";
import { checkEmailCircuit, closeEmailCircuit, openEmailCircuit, peekEmailCircuit } from "../email/circuit";
import { classifyEmailError, type EmailDeliveryError } from "../email/errors";
import { defineJob, type JobContext, type JobDefinition } from "../jobs/types";
import { employees } from "@/modules/org/schema";
import { notificationPreferences, notifications, type EmailStatus } from "./schema";
import { sendEmail } from "./email";
import { getNotificationType } from "./types";
import { SEND_EMAIL_JOB } from "./index";
import { deliverPush, SEND_PUSH_JOB } from "./push";

/** pg-boss retries transient failures this many times (exponential backoff from 60s). */
export const EMAIL_RETRY_LIMIT = 5;

/** Audit action written when delivery is paused (once per pause, not per email). */
export const EMAIL_PAUSED_ACTION = "email.delivery.paused";
/** A successful "Verify connection" (Company settings, audited there) lifts a pause. */
const VERIFY_ACTION = "settings.email.verify";

/**
 * Re-queue the notification's email job for `at`, leaving the row `scheduled`. `from` is the
 * status this job expects the row to be in (`sending` only when it holds the claim), so a
 * duplicate job can never pull a row back out from under the job that is sending it.
 */
async function deferEmail(id: string, at: Date, from: Extract<EmailStatus, "scheduled" | "sending">): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx
      .update(notifications)
      .set({ emailStatus: "scheduled", emailScheduledFor: at })
      .where(and(eq(notifications.id, id), eq(notifications.emailStatus, from)))
      .returning({ id: notifications.id });
    if (rows.length === 0) return;
    await enqueueJob(tx, SEND_EMAIL_JOB, { notificationId: id }, { startAfter: at, singletonKey: `email:${id}:${at.getTime()}` });
  });
}

/** Move a row that is still `scheduled` to a final status that involves no sending. */
async function settleUnsent(id: string, status: Extract<EmailStatus, "muted" | "skipped">): Promise<void> {
  await db.update(notifications).set({ emailStatus: status }).where(and(eq(notifications.id, id), eq(notifications.emailStatus, "scheduled")));
}

/**
 * Atomically claim a scheduled row for sending (`scheduled` → `sending`). Only one job can win,
 * so duplicate jobs for the same notification (outbox replays, pg-boss redelivery) never both
 * send. `emailScheduledFor` becomes the claim time so a stuck claim can be spotted later.
 */
async function claimForSending(id: string): Promise<boolean> {
  const rows = await db
    .update(notifications)
    .set({ emailStatus: "sending", emailScheduledFor: new Date() })
    .where(and(eq(notifications.id, id), eq(notifications.emailStatus, "scheduled")))
    .returning({ id: notifications.id });
  return rows.length > 0;
}

/**
 * Record the outcome of a send that already happened. Never throws: a DB hiccup here must not
 * make pg-boss retry the job (the claim stops a second send anyway, but the row would then be
 * marked failed for an email that was delivered). Retries a few times, then logs.
 */
async function recordSent(id: string, mode: "sent" | "logged"): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await db
        .update(notifications)
        .set({ emailStatus: mode, emailedAt: new Date() })
        .where(and(eq(notifications.id, id), eq(notifications.emailStatus, "sending")));
      return;
    } catch (err) {
      if (attempt === 3) {
        logger.error({ err, notificationId: id }, "email sent but its status could not be recorded; row left in 'sending'");
        return;
      }
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
}

/** Is the circuit open? A successful "Verify connection" since it opened closes it. */
async function deliveryPausedUntil(settings: EmailSettings): Promise<Date | null> {
  const open = peekEmailCircuit();
  if (open) {
    const [verified] = await db
      .select({ at: auditLog.occurredAt })
      .from(auditLog)
      .where(and(eq(auditLog.action, VERIFY_ACTION), eq(auditLog.outcome, "success"), gt(auditLog.occurredAt, open.openedAt)))
      .limit(1);
    if (verified) closeEmailCircuit();
  }
  const c = checkEmailCircuit(settings);
  return c.open ? c.retryAt : null;
}

/** Mailbox-level failure: open the circuit, keep the email queued for after the pause. */
async function pauseDelivery(n: { id: string; type: string }, e: EmailDeliveryError, settings: EmailSettings): Promise<boolean> {
  const pause = openEmailCircuit(e, settings);
  if (!pause) return false;
  await deferEmail(n.id, pause.retryAt, "sending");
  if (pause.opened) {
    await audit(
      null,
      EMAIL_PAUSED_ACTION,
      { type: "email_transport" },
      { code: e.code, smtpReply: e.responseCode, status: e.status, reason: e.message, resumeAt: pause.retryAt.toISOString(), notificationType: n.type },
      { outcome: "failure" },
    );
  }
  logger.warn({ notificationId: n.id, code: e.code, resumeAt: pause.retryAt.toISOString() }, "email delivery paused; notification email re-queued");
  return true;
}

/**
 * Deliver one scheduled notification email (PLAT-02). Runs in the worker via the outbox.
 *
 * At send time it re-checks that the email is still wanted: recipient active (else `skipped`),
 * category not muted since scheduling (`muted`), and not inside the recipient's quiet hours
 * (re-deferred). It then claims the row (`sending`) so only one job ever sends it.
 *
 * Failures:
 * - mailbox-level (bad credentials, sign-in throttling, daily limit): delivery is paused for
 *   the whole process (circuit breaker) and the email stays queued for after the pause;
 * - transient (network, 4xx): the claim is released and the error rethrown for pg-boss to
 *   retry with backoff; the last retry marks the row `failed`;
 * - permanent message-level (invalid recipient, rejected): `failed` straight away.
 * Every `failed` writes an `email.delivery.failed` audit entry that the Email card surfaces;
 * admins can re-queue failed emails from there.
 */
export async function deliverNotificationEmail(notificationId: string, ctx: Pick<JobContext, "retryCount">): Promise<void> {
  const [n] = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      category: notifications.category,
      title: notifications.title,
      body: notifications.body,
      href: notifications.href,
      actorId: notifications.actorId,
      status: notifications.emailStatus,
      recipientId: notifications.recipientId,
      email: employees.workEmail,
      name: employees.displayName,
      active: employees.status,
      timezone: employees.timezone,
      qs: employees.quietHoursStart,
      qe: employees.quietHoursEnd,
    })
    .from(notifications)
    .innerJoin(employees, eq(employees.id, notifications.recipientId))
    .where(eq(notifications.id, notificationId))
    .limit(1);
  if (!n || n.status !== "scheduled") return;
  if (n.active !== "active") {
    await settleUnsent(n.id, "skipped");
    return;
  }

  const def = getNotificationType(n.type);
  if (!def.mandatory) {
    const [pref] = await db
      .select({ email: notificationPreferences.email })
      .from(notificationPreferences)
      .where(and(eq(notificationPreferences.employeeId, n.recipientId), eq(notificationPreferences.category, n.category)))
      .limit(1);
    if (pref && !pref.email) {
      await settleUnsent(n.id, "muted");
      return;
    }
  }

  const now = new Date();
  if (n.qs && n.qe) {
    const sendAt = nextOutsideQuietHours(now, n.timezone, n.qs, n.qe);
    if (sendAt.getTime() - now.getTime() > 60_000) {
      await deferEmail(n.id, sendAt, "scheduled");
      return;
    }
  }

  const settings = emailSettings();
  const pausedUntil = await deliveryPausedUntil(settings);
  if (pausedUntil) {
    await deferEmail(n.id, pausedUntil, "scheduled");
    return;
  }

  if (!(await claimForSending(n.id))) return;

  let actorName: string | null = null;
  if (n.actorId) {
    const [a] = await db.select({ name: employees.displayName }).from(employees).where(eq(employees.id, n.actorId)).limit(1);
    actorName = a?.name ?? null;
  }

  let mode: "sent" | "logged";
  try {
    mode = await sendEmail({
      to: n.email,
      type: n.type,
      category: n.category,
      title: n.title,
      body: n.body,
      href: n.href,
      recipientName: n.name,
      actorName,
      mandatory: def.mandatory,
    });
  } catch (err) {
    const e = classifyEmailError(err);
    if (await pauseDelivery(n, e, settings)) return;
    const attempt = (ctx.retryCount ?? 0) + 1;
    if (!e.permanent && ctx.retryCount < EMAIL_RETRY_LIMIT) {
      // Release the claim so the retry can take it again.
      await db.update(notifications).set({ emailStatus: "scheduled" }).where(and(eq(notifications.id, n.id), eq(notifications.emailStatus, "sending")));
      throw e;
    }
    await db.update(notifications).set({ emailStatus: "failed" }).where(and(eq(notifications.id, n.id), eq(notifications.emailStatus, "sending")));
    await audit(
      null,
      "email.delivery.failed",
      { type: "notification", id: n.id },
      { code: e.code, kind: e.kind, smtpReply: e.responseCode, status: e.status, attempts: attempt, notificationType: n.type, reason: e.message },
      { outcome: "failure" },
    );
    logger.warn({ notificationId: n.id, code: e.code, kind: e.kind, attempts: attempt }, "notification email marked failed");
    return;
  }

  // Outside the send's try/catch on purpose: once the server accepted the message, nothing
  // here may lead to a retry or a `failed` status.
  if (mode === "sent") closeEmailCircuit();
  await recordSent(n.id, mode);
}

export const notificationJobs: JobDefinition[] = [
  defineJob<{ notificationId: string }>({
    name: SEND_EMAIL_JOB,
    retryLimit: EMAIL_RETRY_LIMIT,
    retryDelaySeconds: 60,
    // Two concurrent sends match the SMTP pool size.
    concurrency: 2,
    // Every send is keyed per notification (email:<id>...).
    policy: "short",
    async handler({ notificationId }, ctx) {
      await deliverNotificationEmail(notificationId, ctx);
    },
  }) as JobDefinition,
  // Web Push (NOTIF-03): inert without VAPID keys; every send is keyed push:<id>.
  defineJob<{ notificationId: string }>({
    name: SEND_PUSH_JOB,
    retryLimit: 3,
    retryDelaySeconds: 30,
    concurrency: 4,
    policy: "short",
    expireInSeconds: 120,
    async handler({ notificationId }) {
      const r = await deliverPush(notificationId);
      if (r.outcome !== "sent") logger.debug({ notificationId, outcome: r.outcome }, "push not sent");
    },
  }) as JobDefinition,
];
