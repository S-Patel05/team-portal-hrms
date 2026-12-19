import "server-only";
import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { auditLog } from "@/platform/audit/schema";
import { assertWritable, authorize } from "@/platform/authz/policy";
import { DomainError } from "@/platform/errors";
import { env, emailSettings, isAllowlistedAddress, type EmailDriver } from "@/platform/env";
import { classifyEmailError, deliverEmail, formatFrom, renderTestEmail, verifyEmailTransport } from "@/platform/email";
import { enqueueJob } from "@/platform/outbox";
import { SEND_EMAIL_JOB } from "@/platform/notifications";
import { EMAIL_PAUSED_ACTION } from "@/platform/notifications/jobs";
import { notifications } from "@/platform/notifications/schema";
import type { Actor } from "@/platform/authz/actor";

/**
 * Email delivery status + admin checks for the Email card in Company settings. Everything
 * here is secret-free: driver, host, sender and sanitized results only.
 */
export interface EmailCheck {
  at: string;
  ok: boolean;
  reason: string | null;
  by: string | null;
}

export interface EmailStatus {
  driver: EmailDriver;
  configured: boolean;
  from: string;
  replyTo: string | null;
  smtp: { host: string; port: number; secure: boolean; userSource: string | null } | null;
  lastVerify: EmailCheck | null;
  lastTest: EmailCheck | null;
  /** True when Gmail will rewrite From (it is not the SMTP mailbox) unless it is a "Send mail as" alias. */
  senderDiffers: boolean;
  sent7d: number;
  failed7d: number;
  /** Failed in the last 7 days plus stuck mid-send: what "Retry failed emails" would re-queue. */
  retryable: number;
  /** Waiting to be sent (includes emails held back by a delivery pause). */
  queued: number;
  lastFailure: { at: string; reason: string | null } | null;
  /** Set while the worker has paused delivery after a mailbox-level failure. */
  paused: { at: string; reason: string | null; resumeAt: string | null } | null;
  /**
   * Set while the development email guard applies (NODE_ENV is not production, or a production
   * build with a localhost APP_URL): emails are only logged unless EMAIL_DRIVER is set
   * explicitly AND the recipient is on EMAIL_DEV_ALLOWLIST. Null in a real deployment.
   */
  devMode: {
    /** Why the guard applies. */
    reason: "non_production" | "local_app_url";
    /** Number of EMAIL_DEV_ALLOWLIST entries in effect (addresses and @domains). */
    allowlistSize: number;
    /** "@domain" entries in effect: everyone on them gets real email, cron reminders included. */
    allowedDomains: string[];
    /** "@domain" entries ignored because they cover the seeded people (they would mail them all). */
    ignoredDomains: string[];
    /** Whether the signed-in admin's own address is allowlisted (the test email target). */
    youAllowlisted: boolean;
    /** EMAIL_DRIVER=auto found credentials for this driver but logs instead (non-production). */
    autoSuppressed: "smtp" | "resend" | null;
  } | null;
}

const VERIFY_ACTION = "settings.email.verify";
const TEST_ACTION = "settings.email.test";
const FAILURE_ACTION = "email.delivery.failed";
const REQUEUE_ACTION = "settings.email.requeue";
const TEST_COOLDOWN_MS = 30_000;
/** Each verify is a mail-server sign-in; space them out (any admin) to avoid lockouts. */
const VERIFY_COOLDOWN_MS = 15_000;
/** A row claimed for sending this long ago without an outcome is stuck (worker died mid-send). */
const STUCK_SENDING_MS = 15 * 60_000;
const RETRY_WINDOW_MS = 7 * 86_400_000;

/** Failed in the retry window, or stuck in `sending`. */
function retryableWhere(now: number) {
  return or(
    and(eq(notifications.emailStatus, "failed"), gte(notifications.createdAt, new Date(now - RETRY_WINDOW_MS))),
    and(eq(notifications.emailStatus, "sending"), lt(notifications.emailScheduledFor, new Date(now - STUCK_SENDING_MS))),
  );
}

function metaReason(meta: Record<string, unknown> | null | undefined): string | null {
  const r = meta?.reason;
  return typeof r === "string" ? r : null;
}

export async function getEmailStatus(actor: Actor): Promise<EmailStatus> {
  authorize(actor, "settings.manage");
  const s = emailSettings();
  const now = Date.now();
  const since = new Date(now - 7 * 86_400_000);

  const [latest, counts, pending, retryable] = await Promise.all([
    db
      .selectDistinctOn([auditLog.action], {
        action: auditLog.action,
        at: auditLog.occurredAt,
        outcome: auditLog.outcome,
        meta: auditLog.meta,
        by: auditLog.actorName,
      })
      .from(auditLog)
      .where(inArray(auditLog.action, [VERIFY_ACTION, TEST_ACTION, FAILURE_ACTION, EMAIL_PAUSED_ACTION]))
      .orderBy(auditLog.action, desc(auditLog.occurredAt)),
    db
      .select({
        sent: sql<number>`count(*) filter (where ${notifications.emailStatus} = 'sent')::int`,
        failed: sql<number>`count(*) filter (where ${notifications.emailStatus} = 'failed')::int`,
        lastSentAt: sql<Date | null>`max(${notifications.emailedAt}) filter (where ${notifications.emailStatus} = 'sent')`,
      })
      .from(notifications)
      .where(and(gte(notifications.createdAt, since), inArray(notifications.emailStatus, ["sent", "failed"]))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(inArray(notifications.emailStatus, ["scheduled", "sending"])),
    db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(retryableWhere(now)),
  ]);
  const by = new Map(latest.map((r) => [r.action, r]));
  const check = (action: string): EmailCheck | null => {
    const r = by.get(action);
    return r ? { at: r.at.toISOString(), ok: r.outcome === "success", reason: metaReason(r.meta), by: r.by } : null;
  };
  const failure = by.get(FAILURE_ACTION);

  // A pause lasts until an email goes out again or someone verifies the connection.
  const pause = by.get(EMAIL_PAUSED_ACTION);
  const verify = by.get(VERIFY_ACTION);
  const lastSentAt = counts[0]?.lastSentAt ? new Date(counts[0].lastSentAt) : null;
  const pauseActive =
    pause && !(lastSentAt && lastSentAt > pause.at) && !(verify && verify.outcome === "success" && verify.at > pause.at);
  const resumeAt = pause?.meta && typeof pause.meta.resumeAt === "string" ? pause.meta.resumeAt : null;

  return {
    driver: s.driver,
    configured: s.configured,
    from: formatFrom(s),
    replyTo: s.replyTo,
    smtp: s.driver === "smtp" ? { host: s.smtp.host, port: s.smtp.port, secure: s.smtp.secure, userSource: s.userSource } : null,
    senderDiffers: s.driver === "smtp" && !!s.smtp.user && s.from.address.toLowerCase() !== s.smtp.user.toLowerCase(),
    lastVerify: check(VERIFY_ACTION),
    lastTest: check(TEST_ACTION),
    sent7d: counts[0]?.sent ?? 0,
    failed7d: counts[0]?.failed ?? 0,
    retryable: retryable[0]?.n ?? 0,
    queued: pending[0]?.n ?? 0,
    lastFailure: failure ? { at: failure.at.toISOString(), reason: metaReason(failure.meta) } : null,
    paused: pause && pauseActive ? { at: pause.at.toISOString(), reason: metaReason(pause.meta), resumeAt } : null,
    devMode: s.devGuard
      ? {
          reason: s.devGuard.reason,
          allowlistSize: s.devGuard.allowlist.length,
          allowedDomains: s.devGuard.allowlist.filter((x) => x.startsWith("@")),
          ignoredDomains: s.devGuard.ignoredDomains,
          youAllowlisted: isAllowlistedAddress(actor.email, s.devGuard.allowlist),
          autoSuppressed: s.devGuard.autoSuppressed,
        }
      : null,
  };
}

/**
 * Connect and authenticate with the mail server; sends nothing. Audited. Serialized and
 * rate-limited across all admins (each call is a real sign-in, and repeated sign-ins with a
 * wrong password get the mailbox locked out by Google).
 */
export async function verifyEmailConnection(actor: Actor) {
  authorize(actor, "settings.manage");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"kw.email.verify"}))`);
    const [recent] = await tx
      .select({ at: auditLog.occurredAt })
      .from(auditLog)
      .where(and(eq(auditLog.action, VERIFY_ACTION), gte(auditLog.occurredAt, new Date(Date.now() - VERIFY_COOLDOWN_MS))))
      .limit(1);
    if (recent) throw new DomainError("The connection was just checked. Wait a few seconds before checking again.");
    const res = await verifyEmailTransport();
    await audit(actor, VERIFY_ACTION, { type: "email_transport" }, { driver: res.driver, code: res.code ?? null, reason: res.reason }, { outcome: res.ok ? "success" : "failure", tx });
    return { ok: res.ok, driver: res.driver, reason: res.reason, checkedAt: res.checkedAt.toISOString() };
  });
}

/**
 * Send one test email to the signed-in admin's OWN work address (never another recipient).
 * Goes through `deliverEmail`, so the non-production guard applies (logged unless allowlisted).
 * Refused in "view as" so an admin can't mail the person they are viewing as. Audited.
 * A per-admin advisory lock makes the 30-second cooldown hold for simultaneous clicks.
 */
export async function sendTestEmail(actor: Actor) {
  authorize(actor, "settings.manage");
  assertWritable(actor);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`kw.email.test:${actor.employeeId}`}))`);
    const [recent] = await tx
      .select({ at: auditLog.occurredAt })
      .from(auditLog)
      .where(and(eq(auditLog.action, TEST_ACTION), eq(auditLog.actorEmployeeId, actor.employeeId), gte(auditLog.occurredAt, new Date(Date.now() - TEST_COOLDOWN_MS))))
      .limit(1);
    if (recent) throw new DomainError("A test email was just sent. Wait half a minute before sending another.");

    const s = emailSettings();
    const rendered = renderTestEmail({ appUrl: env().APP_URL, recipientName: actor.name, driver: s.driver, from: formatFrom(s) });
    try {
      const res = await deliverEmail({ to: actor.email, subject: rendered.subject, html: rendered.html, text: rendered.text, tag: "settings.email.test" }, s);
      const reason =
        res.mode === "sent"
          ? `Sent to ${actor.email}.`
          : res.suppressed === "not_allowlisted"
            ? `Development mode: ${actor.email} is not on EMAIL_DEV_ALLOWLIST, so the test was only written to the server log.`
            : res.suppressed
              ? "Development mode: EMAIL_DRIVER is not set to smtp or resend, so the test was only written to the server log."
              : "No email driver is configured, so the test was only written to the server log.";
      await audit(actor, TEST_ACTION, { type: "email_transport" }, { driver: res.driver, mode: res.mode, reason }, { outcome: res.mode === "sent" ? "success" : "failure", tx });
      return { ok: res.mode === "sent", mode: res.mode, to: actor.email, reason };
    } catch (err) {
      const e = classifyEmailError(err);
      await audit(actor, TEST_ACTION, { type: "email_transport" }, { driver: s.driver, code: e.code, reason: e.summary }, { outcome: "failure", tx });
      return { ok: false, mode: "failed" as const, to: actor.email, reason: e.summary };
    }
  });
}

/**
 * Re-queue notification emails that failed in the last 7 days, plus any stuck mid-send for
 * 15+ minutes (a worker that died while sending; rarely, that email did go out and the
 * recipient gets it twice). Use after fixing credentials or once a sending limit has reset.
 * Each email still honours mutes, quiet hours and inactive recipients when its job runs.
 */
export async function requeueFailedEmails(actor: Actor) {
  authorize(actor, "settings.manage");
  assertWritable(actor);
  const now = new Date();
  const ids = await db.transaction(async (tx) => {
    const rows = await tx
      .update(notifications)
      .set({ emailStatus: "scheduled", emailScheduledFor: now })
      .where(retryableWhere(now.getTime()))
      .returning({ id: notifications.id });
    for (const r of rows) {
      await enqueueJob(tx, SEND_EMAIL_JOB, { notificationId: r.id }, { singletonKey: `email:${r.id}:requeue:${now.getTime()}` });
    }
    await audit(actor, REQUEUE_ACTION, { type: "email_transport" }, { count: rows.length }, { tx });
    return rows.map((r) => r.id);
  });
  return { requeued: ids.length };
}
