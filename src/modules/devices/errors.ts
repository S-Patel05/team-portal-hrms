/**
 * Errors of the browser-extension API, in the contract's vocabulary (`EXT_ERROR_CODES`).
 * `toExtError` maps the portal's AppErrors and zod errors onto it, so services stay unchanged.
 */
import { z } from "zod";
import type { ExtErrorCode } from "@/contracts/ext";
import { isAppError } from "@/platform/errors";

export class ExtError extends Error {
  readonly code: ExtErrorCode;
  readonly status: number;
  readonly fieldErrors?: Record<string, string[]>;
  readonly retryAfterSeconds?: number;
  constructor(code: ExtErrorCode, message: string, status: number, extra: { fieldErrors?: Record<string, string[]>; retryAfterSeconds?: number } = {}) {
    super(message);
    this.name = "ExtError";
    this.code = code;
    this.status = status;
    this.fieldErrors = extra.fieldErrors;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

export const extErrors = {
  invalidGrant: (message: string) => new ExtError("invalid_grant", message, 400),
  invalidToken: () => new ExtError("invalid_token", "This sign-in is not valid. Refresh it or connect again.", 401),
  tokenExpired: () => new ExtError("token_expired", "This sign-in has expired. Refresh it and try again.", 401),
  grantRevoked: (message = "This browser was disconnected from the portal. Connect it again to continue.") => new ExtError("grant_revoked", message, 401),
  accountInactive: () => new ExtError("account_inactive", "This portal account is no longer active. Ask your admin.", 401),
  unauthenticated: () => new ExtError("unauthenticated", "Connect this browser to the portal first.", 401),
  rateLimited: (retryAfterSeconds: number) => new ExtError("rate_limited", "Too many requests. Wait a moment and try again.", 429, { retryAfterSeconds }),
  originNotAllowed: () => new ExtError("origin_not_allowed", "This origin may not use the portal extension API.", 403),
  insufficientScope: () =>
    new ExtError("insufficient_scope", "This browser was not allowed to do that when it was connected. Connect it again to allow it.", 403),
  notFound: (message = "Not found.") => new ExtError("not_found", message, 404),
  invalidRequest: (message: string) => new ExtError("invalid_request", message, 400),
};

const APP_ERROR_MAP: Record<string, { code: ExtErrorCode; status: number }> = {
  UNAUTHENTICATED: { code: "unauthenticated", status: 401 },
  FORBIDDEN: { code: "forbidden", status: 403 },
  READ_ONLY: { code: "forbidden", status: 403 },
  NOT_FOUND: { code: "not_found", status: 404 },
  VALIDATION: { code: "validation", status: 422 },
  CONFLICT: { code: "conflict", status: 409 },
  RATE_LIMITED: { code: "rate_limited", status: 429 },
  DOMAIN: { code: "domain", status: 400 },
};

export function toExtError(err: unknown): ExtError {
  if (err instanceof ExtError) return err;
  if (err instanceof z.ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of err.issues) {
      const key = issue.path.join(".") || "_";
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return new ExtError("validation", "Please check the highlighted fields.", 422, { fieldErrors });
  }
  if (isAppError(err)) {
    const m = APP_ERROR_MAP[err.code] ?? { code: "domain" as const, status: 400 };
    return new ExtError(m.code, err.message, m.status, { fieldErrors: err.fieldErrors });
  }
  return new ExtError("internal", "Something went wrong. Please try again.", 500);
}
