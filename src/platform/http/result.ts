/** Client-safe result envelope returned by every server action built with `defineAction`. */
export type ActionError = {
  code: "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION" | "CONFLICT" | "READ_ONLY" | "RATE_LIMITED" | "DOMAIN" | "INTERNAL";
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };

export function isOk<T>(r: ActionResult<T>): r is { ok: true; data: T } {
  return r.ok;
}
