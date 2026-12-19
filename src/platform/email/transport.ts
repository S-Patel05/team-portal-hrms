import "server-only";
import { createHash } from "node:crypto";
import nodemailer, { type SMTPPoolOptions, type Transporter } from "nodemailer";
import type { EmailSettings } from "../env";

/**
 * Pooled SMTP transport for Gmail / Google Workspace.
 *
 * Workspace mailboxes may send about 2,000 messages a day (500 on trial accounts) and Google
 * throttles bursts, so the pool keeps at most two connections and paces delivery at 20
 * messages a minute. Notification volume for a ~15-person company stays far below both.
 */
export const SMTP_POOL_LIMITS = {
  maxConnections: 2,
  maxMessages: 100,
  rateDelta: 60_000,
  rateLimit: 20,
} as const;

export function smtpTransportOptions(s: EmailSettings): SMTPPoolOptions & { pool: true } {
  return {
    pool: true,
    host: s.smtp.host,
    port: s.smtp.port,
    secure: s.smtp.secure,
    // Port 587: upgrade with STARTTLS and refuse to continue in clear text.
    requireTLS: !s.smtp.secure,
    auth: s.smtp.user && s.smtp.pass ? { user: s.smtp.user, pass: s.smtp.pass } : undefined,
    ...SMTP_POOL_LIMITS,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    tls: { minVersion: "TLSv1.2", servername: s.smtp.host },
    // Never let nodemailer print protocol transcripts (they include the AUTH exchange).
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

let shared: { key: string; transport: Transporter } | null = null;
let override: Transporter | null = null;

/** Cache key that changes when credentials rotate, without holding the secret itself. */
export function transportFingerprint(s: EmailSettings): string {
  const passHash = createHash("sha256").update(s.smtp.pass ?? "").digest("hex").slice(0, 12);
  return [s.smtp.host, s.smtp.port, s.smtp.secure, s.smtp.user ?? "", passHash].join("|");
}

/** The process-wide pooled transport (created lazily, rebuilt if settings change). */
export function getSmtpTransport(s: EmailSettings): Transporter {
  if (override) return override;
  const key = transportFingerprint(s);
  if (shared?.key === key) return shared.transport;
  shared?.transport.close();
  shared = { key, transport: nodemailer.createTransport(smtpTransportOptions(s)) };
  return shared.transport;
}

/** Close pooled connections (worker shutdown, CLI scripts). */
export function closeSmtpTransport(): void {
  shared?.transport.close();
  shared = null;
}

/** Tests: route SMTP sends through e.g. `nodemailer.createTransport({ jsonTransport: true })`. */
export function setSmtpTransportForTesting(t: Transporter | null): void {
  override = t;
}
