/**
 * Structured email delivery errors. `reason` is written by us from the SMTP reply class and
 * code; the raw server response is never copied in (it can echo addresses, and we never want
 * credentials or message content to reach logs, the audit log or the admin UI).
 */
export type EmailErrorKind = "transient" | "permanent";

export type EmailErrorCode =
  | "auth_failed"
  | "app_password_required"
  | "not_configured"
  | "invalid_recipient"
  | "invalid_message"
  | "sending_limit"
  | "rejected"
  | "rate_limited"
  | "login_throttled"
  | "connection"
  | "timeout"
  | "tls"
  | "unknown";

const REASONS: Record<EmailErrorCode, string> = {
  auth_failed: "The mail server rejected the username or app password.",
  app_password_required: "The account needs a Google app password (2-Step Verification is on).",
  not_configured: "Email credentials are not configured for the selected driver.",
  invalid_recipient: "The recipient address is invalid or was rejected.",
  invalid_message: "The message could not be built (invalid header or content).",
  sending_limit: "The mailbox hit its daily sending limit.",
  rejected: "The mail server permanently rejected the message.",
  rate_limited: "The mail server asked us to slow down; will retry.",
  login_throttled: "The mail server is refusing sign-ins for now (too many login attempts); will retry later.",
  connection: "Could not connect to the mail server; will retry.",
  timeout: "The mail server timed out; will retry.",
  tls: "The TLS handshake with the mail server failed.",
  unknown: "Unexpected email delivery error.",
};

export class EmailDeliveryError extends Error {
  readonly kind: EmailErrorKind;
  readonly code: EmailErrorCode;
  readonly responseCode: number | null;
  /** Enhanced status code such as "5.7.8" when the server sent one. */
  readonly status: string | null;

  constructor(code: EmailErrorCode, kind: EmailErrorKind, opts: { responseCode?: number | null; status?: string | null; reason?: string } = {}) {
    super(opts.reason ?? REASONS[code]);
    this.name = "EmailDeliveryError";
    this.code = code;
    this.kind = kind;
    this.responseCode = opts.responseCode ?? null;
    this.status = opts.status ?? null;
  }

  get permanent() {
    return this.kind === "permanent";
  }

  /** Short, secret-free summary for logs, audit meta and the admin UI. */
  get summary() {
    const tail = [this.responseCode, this.status].filter(Boolean).join(" ");
    return tail ? `${this.message} (${tail})` : this.message;
  }
}

const TRANSIENT_CODES: Record<string, EmailErrorCode> = {
  ECONNECTION: "connection",
  ESOCKET: "connection",
  EDNS: "connection",
  ECONNREFUSED: "connection",
  ECONNRESET: "connection",
  EPIPE: "connection",
  EHOSTUNREACH: "connection",
  ENETUNREACH: "connection",
  EAI_AGAIN: "connection",
  EPROXY: "connection",
  EMAXLIMIT: "connection",
  ETIMEDOUT: "timeout",
  ETLS: "tls",
};

interface SmtpLikeError {
  code?: unknown;
  responseCode?: unknown;
  response?: unknown;
  message?: unknown;
}

/** Map any thrown value (nodemailer, Resend, ours) to an EmailDeliveryError. */
export function classifyEmailError(err: unknown): EmailDeliveryError {
  if (err instanceof EmailDeliveryError) return err;
  const e = (err ?? {}) as SmtpLikeError;
  const code = typeof e.code === "string" ? e.code : "";
  const responseCode = typeof e.responseCode === "number" ? e.responseCode : null;
  const text = `${typeof e.response === "string" ? e.response : ""} ${typeof e.message === "string" ? e.message : ""}`;
  const status = /\b([245]\.\d{1,3}\.\d{1,3})\b/.exec(text)?.[1] ?? null;
  const make = (c: EmailErrorCode, kind: EmailErrorKind) => new EmailDeliveryError(c, kind, { responseCode, status });

  if (code === "ENOAUTH") return make("not_configured", "permanent");
  // 4yz replies (and 503 bad sequence) are temporary per RFC 5321. Gmail's
  // "454 4.7.0 Too many login attempts" arrives with code EAUTH: more logins make it worse.
  if (code === "EAUTH" && responseCode !== null && responseCode >= 400 && responseCode < 500) return make("login_throttled", "transient");
  if (responseCode !== null && ((responseCode >= 400 && responseCode < 500) || responseCode === 503)) {
    return make(responseCode === 503 ? "connection" : "rate_limited", "transient");
  }
  if (status === "5.7.9" || responseCode === 534) return make("app_password_required", "permanent");
  if (code === "EAUTH" || responseCode === 535) return make("auth_failed", "permanent");
  if (status === "5.4.5" || status === "5.5.3") return make("sending_limit", "permanent");
  if (code === "EENVELOPE" || status?.startsWith("5.1.")) return make("invalid_recipient", "permanent");
  if (code === "EMESSAGE" || code === "ECONFIG" || code === "EMAXRECIPIENTS") return make("invalid_message", "permanent");
  if (responseCode !== null && responseCode >= 500) return make("rejected", "permanent");
  const transient = TRANSIENT_CODES[code];
  if (transient) return make(transient, "transient");
  return make("unknown", "transient");
}

/** How long to pause ALL delivery after a mailbox-level failure (see `deliveryPauseMs`). */
export const EMAIL_PAUSE_MS = {
  /** Bad or missing credentials: one sign-in probe per half hour until fixed or verified. */
  credentials: 30 * 60_000,
  /** Google is throttling sign-ins (454 4.7.0): back off instead of adding more logins. */
  loginThrottled: 30 * 60_000,
  /**
   * Daily sending limit (5.4.5). Google counts a rolling 24 hours, so capacity comes back
   * gradually; a probe is one rejected message (no extra sign-in), so try again every 2 hours.
   */
  sendingLimit: 2 * 60 * 60_000,
} as const;

/**
 * Failures that concern the mailbox or the credentials, not the message: delivery is paused
 * (the notification stays queued and is retried later) instead of the email being marked
 * failed. Returns the pause length, or null for message-level errors.
 */
export function deliveryPauseMs(e: EmailDeliveryError): number | null {
  switch (e.code) {
    case "auth_failed":
    case "app_password_required":
    case "not_configured":
      return EMAIL_PAUSE_MS.credentials;
    case "login_throttled":
      return EMAIL_PAUSE_MS.loginThrottled;
    case "sending_limit":
      return EMAIL_PAUSE_MS.sendingLimit;
    default:
      return null;
  }
}
