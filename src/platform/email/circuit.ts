import "server-only";
import type { EmailSettings } from "../env";
import { deliveryPauseMs, type EmailDeliveryError, type EmailErrorCode } from "./errors";
import { transportFingerprint } from "./transport";

/**
 * Process-wide circuit breaker for outgoing email. After a mailbox-level failure (bad app
 * password, sign-in throttling, daily sending limit) every further attempt would fail the same
 * way, and repeated bad sign-ins make Google lock the account out. So the first such failure
 * opens the circuit: callers stop contacting the server and re-defer their work until
 * `retryAt`. Then exactly one caller gets a probe; a success closes the circuit, another
 * mailbox-level failure re-opens it.
 *
 * The circuit also closes when the SMTP settings change (new credentials after a restart, or
 * a different fingerprint) and when a "Verify connection" succeeds (in this process via
 * `verifyEmailTransport`, in the worker via the audit log, see notifications/jobs.ts).
 */
export interface EmailCircuitState {
  code: EmailErrorCode;
  reason: string;
  openedAt: Date;
  retryAt: Date;
}

let state: (EmailCircuitState & { key: string; pauseMs: number }) | null = null;

export type EmailCircuitCheck = { open: false; probe: boolean } | ({ open: true } & EmailCircuitState);

/**
 * May the caller contact the mail server now? While open, returns when to try again. When the
 * pause has elapsed, the first caller is let through as a probe and the window is pushed out
 * again so concurrent callers keep waiting for the probe's outcome.
 */
export function checkEmailCircuit(settings: EmailSettings, now: Date = new Date()): EmailCircuitCheck {
  if (!state) return { open: false, probe: false };
  if (state.key !== transportFingerprint(settings)) {
    state = null;
    return { open: false, probe: false };
  }
  if (now.getTime() >= state.retryAt.getTime()) {
    state.retryAt = new Date(now.getTime() + state.pauseMs);
    return { open: false, probe: true };
  }
  return { open: true, code: state.code, reason: state.reason, openedAt: state.openedAt, retryAt: state.retryAt };
}

/**
 * Open (or re-open) the circuit for a mailbox-level failure. Returns null when the error is
 * message-level (no pause), else the resume time and whether this call opened a closed circuit.
 */
export function openEmailCircuit(e: EmailDeliveryError, settings: EmailSettings, now: Date = new Date()): { retryAt: Date; opened: boolean } | null {
  const pauseMs = deliveryPauseMs(e);
  if (pauseMs === null) return null;
  const opened = state === null;
  const retryAt = new Date(now.getTime() + pauseMs);
  state = { key: transportFingerprint(settings), code: e.code, reason: e.summary, openedAt: state?.openedAt ?? now, retryAt, pauseMs };
  return { retryAt, opened };
}

export function closeEmailCircuit(): void {
  state = null;
}

/** Current state without side effects (status display, tests). */
export function peekEmailCircuit(): EmailCircuitState | null {
  return state ? { code: state.code, reason: state.reason, openedAt: state.openedAt, retryAt: state.retryAt } : null;
}
