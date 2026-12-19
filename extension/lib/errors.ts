import type { ExtErrorCode } from "@kw/contract";

/** Codes the server sends (`EXT_ERROR_CODES`) plus the client's own. */
export type ApiErrorCode = ExtErrorCode | "offline" | "not_connected" | "bad_response";

/** Errors that mean "this browser is no longer connected": show Connect again, never retry. */
export const DISCONNECTING_CODES: ReadonlySet<ApiErrorCode> = new Set(["grant_revoked", "account_inactive", "invalid_grant"]);

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly fieldErrors?: Record<string, string[]>;
  readonly retryAfterSeconds?: number;

  constructor(code: ApiErrorCode, message: string, status = 0, extra: { fieldErrors?: Record<string, string[]>; retryAfterSeconds?: number } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.fieldErrors = extra.fieldErrors;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }

  get disconnects(): boolean {
    return DISCONNECTING_CODES.has(this.code);
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

const FALLBACK: Partial<Record<ApiErrorCode, string>> = {
  offline: "Can’t reach the portal. Check your internet connection and try again.",
  not_connected: "Connect this browser to the portal first.",
  bad_response: "The portal sent an answer we couldn’t read. Please try again.",
  rate_limited: "Too many requests at once. Wait a moment and try again.",
  internal: "Something went wrong on the portal’s side. Please try again.",
  forbidden: "You don’t have permission to do that.",
  insufficient_scope: "This browser isn’t allowed to do that. Use the portal instead.",
  grant_revoked: "This browser was disconnected from the portal.",
  account_inactive: "Your portal account is not active. Ask your admin.",
  invalid_grant: "Your sign-in in this browser has ended. Connect again.",
};

/** One plain sentence for a toast or an error line. */
export function messageOf(err: unknown): string {
  if (isApiError(err)) {
    if (err.code === "rate_limited" && err.retryAfterSeconds) return `Too many requests. Try again in ${err.retryAfterSeconds} seconds.`;
    if (err.message && err.code !== "internal" && err.code !== "bad_response") return err.message;
    return FALLBACK[err.code] ?? "Something went wrong. Please try again.";
  }
  if (err instanceof Error && err.message) return err.message;
  return "Something went wrong. Please try again.";
}

/** The first message for a field, when the server rejected the form. */
export function fieldError(err: unknown, field: string): string | undefined {
  return isApiError(err) ? err.fieldErrors?.[field]?.[0] : undefined;
}
