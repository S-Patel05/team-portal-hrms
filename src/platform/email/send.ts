import "server-only";
import { Resend } from "resend";
import { emailSettings, isAllowlistedAddress, isProduction, type EmailDriver, type EmailSettings } from "../env";
import { logger } from "../logger";
import { maskAddress, normalizeAddress, sanitizeDisplayName, sanitizeHeaderText } from "./address";
import { classifyEmailError, EmailDeliveryError, type EmailErrorCode } from "./errors";
import { closeEmailCircuit } from "./circuit";
import { getSmtpTransport } from "./transport";

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Overrides EMAIL_REPLY_TO for this message. */
  replyTo?: string | null;
  /** Short non-PII label for logs, e.g. the notification type. */
  tag?: string;
}

export interface SendResult {
  mode: "sent" | "logged";
  driver: EmailDriver;
  messageId: string | null;
  /** Set when the non-production guard kept this email from being delivered. */
  suppressed?: DevSuppressionReason;
}

/** Why the non-production guard logged an email instead of delivering it. */
export type DevSuppressionReason = "driver_log" | "auto_driver" | "not_allowlisted";

/**
 * The development delivery guard, checked by `deliverEmail` (the single send choke point:
 * notification jobs, the Settings test email and share-link emails all go through it) and by
 * `notify()` when it creates a notification. While `settings.devGuard` is set (NODE_ENV is not
 * production, or APP_URL is localhost) a real send needs BOTH an explicit
 * EMAIL_DRIVER=smtp|resend AND a recipient on EMAIL_DEV_ALLOWLIST. Returns null when delivery
 * may proceed (always in a real deployment). Belt and braces: settings resolved for production
 * but used in a process that is not production (NODE_ENV) are still guarded, with an empty
 * allowlist.
 */
export function devSuppression(to: string, settings: EmailSettings): DevSuppressionReason | null {
  const g =
    settings.devGuard ?? (isProduction() ? null : { reason: "non_production" as const, allowlist: [], ignoredDomains: [], autoSuppressed: null });
  if (!g) return null;
  if (settings.driver === "log") return g.autoSuppressed ? "auto_driver" : "driver_log";
  return isAllowlistedAddress(to, g.allowlist) ? null : "not_allowlisted";
}

/** "Team Portal <ops@…>" for display (no secrets). */
export function formatFrom(s: EmailSettings): string {
  return `${sanitizeDisplayName(s.from.name)} <${s.from.address}>`;
}

/**
 * Deliver one email through the active driver. Validates the recipient and every header
 * value first (header-injection safe), sends a plain-text and an HTML part, and throws an
 * `EmailDeliveryError` (`kind` transient | permanent) on failure. Logs carry a masked
 * recipient, the driver, the tag and the message id: never credentials, subjects or bodies.
 */
export async function deliverEmail(msg: OutgoingEmail, settings: EmailSettings = emailSettings()): Promise<SendResult> {
  const started = Date.now();
  const to = normalizeAddress(msg.to);
  const subject = sanitizeHeaderText(msg.subject, 200);
  if (!subject) throw new EmailDeliveryError("invalid_message", "permanent", { reason: "The email subject is empty." });
  const tag = msg.tag ? sanitizeHeaderText(msg.tag, 64) : undefined;
  const base = { driver: settings.driver, to: maskAddress(to), tag };

  const suppressed = devSuppression(to, settings);
  if (suppressed) {
    logger.info({ ...base, reason: suppressed, chars: msg.text.length }, "email suppressed (non-production)");
    return { mode: "logged", driver: settings.driver, messageId: null, suppressed };
  }
  if (settings.driver === "log") {
    logger.info({ ...base, chars: msg.text.length }, "email logged (no email driver configured)");
    return { mode: "logged", driver: "log", messageId: null };
  }

  try {
    if (!settings.configured) throw new EmailDeliveryError("not_configured", "permanent");
    let fromAddress: string;
    try {
      fromAddress = normalizeAddress(settings.from.address);
    } catch {
      throw new EmailDeliveryError("invalid_message", "permanent", { reason: "EMAIL_FROM is not a valid address." });
    }
    const fromName = sanitizeDisplayName(settings.from.name);
    const replyToRaw = msg.replyTo ?? settings.replyTo;
    let replyTo: string | undefined;
    if (replyToRaw) {
      try {
        replyTo = normalizeAddress(replyToRaw);
      } catch {
        throw new EmailDeliveryError("invalid_message", "permanent", { reason: "The reply-to address is not valid." });
      }
    }

    let messageId: string | null = null;
    if (settings.driver === "smtp") {
      const info = await getSmtpTransport(settings).sendMail({
        from: { name: fromName, address: fromAddress },
        to,
        replyTo,
        subject,
        text: msg.text,
        html: msg.html,
        headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "OOF, AutoReply" },
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      const rejected = (info as { rejected?: unknown[] }).rejected;
      if (Array.isArray(rejected) && rejected.length > 0) throw new EmailDeliveryError("invalid_recipient", "permanent");
      messageId = typeof info.messageId === "string" ? info.messageId : null;
    } else {
      const resend = new Resend(settings.resendApiKey!);
      const { data, error } = await resend.emails.send({
        from: `${fromName} <${fromAddress}>`,
        to,
        replyTo,
        subject,
        html: msg.html,
        text: msg.text,
        headers: { "Auto-Submitted": "auto-generated" },
      });
      if (error) {
        const status = (error as { statusCode?: number | null }).statusCode ?? null;
        const name = (error as { name?: string }).name ?? "";
        const code: EmailErrorCode =
          name === "validation_error" ? "invalid_message" : status === 401 || status === 403 ? "auth_failed" : status === 429 ? "rate_limited" : "unknown";
        throw new EmailDeliveryError(code, code === "rate_limited" || code === "unknown" ? "transient" : "permanent");
      }
      messageId = data?.id ?? null;
    }
    logger.info({ ...base, messageId, ms: Date.now() - started }, "email sent");
    return { mode: "sent", driver: settings.driver, messageId };
  } catch (err) {
    const e = classifyEmailError(err);
    logger.warn({ ...base, code: e.code, kind: e.kind, responseCode: e.responseCode, status: e.status, ms: Date.now() - started }, "email delivery failed");
    throw e;
  }
}

export interface VerifyResult {
  ok: boolean;
  driver: EmailDriver;
  /** Sanitized, secret-free explanation. */
  reason: string;
  code?: EmailErrorCode;
  checkedAt: Date;
}

/**
 * Check the active driver without sending anything. SMTP: open a connection, upgrade TLS
 * and authenticate (`transporter.verify()`), then hang up.
 */
export async function verifyEmailTransport(settings: EmailSettings = emailSettings()): Promise<VerifyResult> {
  const checkedAt = new Date();
  if (settings.driver === "log") {
    const reason = settings.devGuard?.autoSuppressed
      ? `Development mode: ${settings.devGuard.autoSuppressed === "smtp" ? "SMTP" : "Resend"} credentials are set, but EMAIL_DRIVER=auto only logs emails outside production. Set EMAIL_DRIVER=${settings.devGuard.autoSuppressed} and list recipients in EMAIL_DEV_ALLOWLIST to deliver to them.`
      : "No SMTP or Resend credentials are set, so emails are only written to the log.";
    return { ok: false, driver: "log", code: "not_configured", reason, checkedAt };
  }
  if (!settings.configured) {
    return { ok: false, driver: settings.driver, code: "not_configured", reason: new EmailDeliveryError("not_configured", "permanent").message, checkedAt };
  }
  if (settings.driver === "resend") {
    return { ok: true, driver: "resend", reason: "A Resend API key is set. Resend has no send-free connection check; use a test email.", checkedAt };
  }
  try {
    await getSmtpTransport(settings).verify();
    // Credentials work again: lift any delivery pause this process is holding.
    closeEmailCircuit();
    const sameSender = settings.smtp.user && settings.from.address.toLowerCase() === settings.smtp.user.toLowerCase();
    return {
      ok: true,
      driver: "smtp",
      reason: sameSender
        ? `Signed in to ${settings.smtp.host}:${settings.smtp.port} as the sending mailbox.`
        : `Signed in to ${settings.smtp.host}:${settings.smtp.port}. The From address differs from the SMTP user; Gmail rewrites it unless it is a verified “Send mail as” alias.`,
      checkedAt,
    };
  } catch (err) {
    const e = classifyEmailError(err);
    logger.warn({ driver: "smtp", code: e.code, responseCode: e.responseCode, status: e.status }, "email transport verification failed");
    return { ok: false, driver: "smtp", code: e.code, reason: e.summary, checkedAt };
  }
}
