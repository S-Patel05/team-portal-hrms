import "server-only";
import { env } from "../env";
import { deliverEmail, renderNotificationEmail, type SendResult } from "../email";

/**
 * Notification email entry point used by the worker job (`notifications.send-email`).
 * Rendering lives in `src/platform/email/templates.ts`, delivery (SMTP / Resend / log) in
 * `src/platform/email/send.ts`.
 */
export interface EmailMessage {
  to: string;
  title: string;
  body?: string | null;
  href?: string | null;
  /** Notification type; selects the template (CTA, privacy rules). */
  type?: string;
  category?: string | null;
  recipientName?: string | null;
  actorName?: string | null;
  mandatory?: boolean;
  /** Kept for callers of the old API; the subject is the (sanitized) title. */
  subject?: string;
  ctaLabel?: string;
}

export function renderEmail(msg: EmailMessage) {
  return renderNotificationEmail(
    {
      type: msg.type ?? "system.notice",
      category: msg.category,
      title: msg.subject ?? msg.title,
      body: msg.body,
      href: msg.href,
      recipientName: msg.recipientName,
      actorName: msg.actorName,
      mandatory: msg.mandatory,
    },
    { appUrl: env().APP_URL },
  );
}

/** Kept for compatibility with earlier callers. */
export function renderEmailHtml(msg: EmailMessage): string {
  return renderEmail(msg).html;
}

/** Render and deliver. Throws `EmailDeliveryError` (transient | permanent) on failure. */
export async function sendEmail(msg: EmailMessage): Promise<SendResult["mode"]> {
  const rendered = renderEmail(msg);
  const res = await deliverEmail({ to: msg.to, subject: rendered.subject, html: rendered.html, text: rendered.text, tag: msg.type });
  return res.mode;
}
