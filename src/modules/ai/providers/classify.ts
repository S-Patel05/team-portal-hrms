import { AiProviderError, TRANSIENT_KINDS, clampRetry, retryAfterFrom, type AiErrorKind } from "./types";

/**
 * Turn an SDK HTTP error into a safe, classified `AiProviderError` for the credential chain
 * (from each provider's published error docs). Classification reads status, error type/code
 * and Retry-After; the provider's raw message is consulted only for known billing wording and is
 * never copied into the result, so nothing a provider echoes back (request ids, partial payloads,
 * a key fragment) reaches logs, the database or users.
 */
export type ProviderFlavor = "anthropic" | "openai" | "gemini" | "xai" | "compatible";

export interface HttpErrorLike {
  status?: number;
  headers?: unknown;
  message?: string;
  /** Anthropic / OpenAI `error.type` ("billing_error", "insufficient_quota", ...). */
  type?: string | null;
  /** OpenAI `error.code`, Gemini `error.code` ("quota_exceeded", "payment_required", ...). */
  code?: string | null;
  /** Anthropic `error.details.error_code` ("enforced_spend_limit_reached"). */
  errorCode?: string | null;
  /** Gemini `error.details[].QuotaFailure.violations[].quotaId` ("GenerateRequestsPerDayPerProjectPerModel-FreeTier"). */
  quotaIds?: string[];
  /** Gemini `error.details[].RetryInfo.retryDelay` ("35s"), in ms. */
  retryDelayMs?: number;
}

/** Codes that mean "out of credit / over a spend limit": fail over, do not retry this key soon. */
const CREDIT_CODES = /insufficient_quota|credit_balance|spend_limit|usage_limit_exceeded|payment_required|billing_hard_limit|billing_not_active|enforced_spend_limit/i;
/**
 * Billing wording: Anthropic's legacy 400 "credit balance is too low", OpenAI's insufficient_quota
 * text, and xAI's 403 "has either used all available credits or reached its monthly spending limit"
 * (wording from third-party reports: verify against a real response). Not applied to Gemini, whose
 * rate-quota 429s also say "exceeded your current quota".
 */
const CREDIT_WORDING = /credit balance is too low|credit balance too low|used all available credits|monthly spending limit|insufficient[_ ]quota|out of credits|prepaid credits? (are|is) (exhausted|depleted)/i;
/**
 * A rejected key reported as a 400 rather than a 401: Google's "API key not valid" (INVALID_ARGUMENT
 * with reason API_KEY_INVALID) and xAI's "Incorrect API key provided". Without this the chain would
 * stop on a "bad request" instead of failing over and flagging the key.
 */
const AUTH_WORDING = /incorrect api key|invalid api key|api key not valid|api_key_invalid|invalid x-api-key|no api key provided|api key (has )?expired/i;
/**
 * A request THIS provider cannot take but another might (so the chain fails over instead of
 * stopping): the prompt is over this model's context window, the payload is over its size limit,
 * or a parameter / schema keyword is outside what it supports. Codes and wording from OpenAI
 * (context_length_exceeded, unsupported_parameter), Anthropic (413 request_too_large, "prompt is
 * too long"), Gemini ("input token count exceeds the maximum") and xAI ("maximum prompt length").
 */
const UNSUPPORTED_CODES = /context_length_exceeded|string_above_max_length|request_too_large|payload_too_large|unsupported_parameter|unsupported_value|unsupported_model_parameter|invalid_json_schema|response_schema/i;
const UNSUPPORTED_WORDING =
  /context[_ ](length|window)|prompt is too long|too many (input )?tokens|input token count|exceeds the (maximum|context)|maximum (context|prompt) length|request too large|payload too large|not supported (with|for|by) this model|is not supported for this model|unsupported (parameter|value)|schema (keyword|feature)s? (is |are )?not supported/i;
/** Safety / content blocks (Gemini block reasons; generic content-filter codes). */
const SAFETY_CODES = /safety|prohibited_content|recitation|spii|blocklist|content_blocked|content_filter|image_safety/i;

export function classifyHttpError(flavor: ProviderFlavor, providerName: string, e: HttpErrorLike, now = Date.now()): AiProviderError {
  const status = typeof e.status === "number" ? e.status : undefined;
  const type = (e.type ?? "").toLowerCase();
  const code = `${e.code ?? ""} ${e.errorCode ?? ""}`.trim().toLowerCase();
  let kind: AiErrorKind;
  // Retry-After header first; Gemini sends its wait in the body (RetryInfo.retryDelay) instead.
  let retryAfterMs = retryAfterFrom(e.headers, now) ?? e.retryDelayMs;
  const quotaIds = e.quotaIds ?? [];
  // Gemini 429 RESOURCE_EXHAUSTED with "limit: 0": this key has no quota at all for the model (a
  // free-tier key on a paid-only model); waiting will not help, like an empty credit balance.
  const geminiNoQuota = flavor === "gemini" && (status === 429 || /resource_exhausted/.test(code)) && /\blimit: ?0\b/i.test(e.message ?? "");

  if (status === 499 || code === "cancelled") kind = "cancelled";
  else if (geminiNoQuota || status === 402 || type === "billing_error" || CREDIT_CODES.test(code) || CREDIT_CODES.test(type) || (flavor !== "gemini" && CREDIT_WORDING.test(e.message ?? ""))) {
    // Includes Anthropic's 429 enforced_spend_limit_reached and OpenAI's 429 insufficient_quota:
    // a 429 status, but a billing problem that waiting a minute will not fix.
    kind = "insufficient_credit";
    // Gemini's per-minute retryDelay does not apply to a key with no quota at all: use the credit cool-down.
    if (geminiNoQuota) retryAfterMs = undefined;
  } else if (SAFETY_CODES.test(code)) kind = "refused";
  else if (status === 401 || type === "authentication_error" || /invalid_api_key|api_key_invalid|unauthenticated|authentication/.test(code) || AUTH_WORDING.test(e.message ?? "")) kind = "invalid_auth";
  else if (status === 403 || type === "permission_error" || /permission_denied/.test(code)) kind = "invalid_auth";
  else if (status === 404 || type === "not_found_error" || /model_not_found|not_found/.test(code)) kind = "model_unavailable";
  else if (status === 429 || type === "rate_limit_error" || /rate_limit|too_many_requests|slow_down|quota_exceeded|resource_exhausted/.test(code)) {
    kind = "rate_limited";
    // Gemini's daily quotas (quotaId "...PerDay...") reset at midnight Pacific: wait for the reset,
    // not a minute (the body's retryDelay is the per-minute hint and does not apply to a day quota).
    if (flavor === "gemini" && (quotaIds.some((q) => /per ?day/i.test(q)) || (/quota_exceeded/.test(code) && retryAfterMs === undefined))) retryAfterMs = msUntilPacificMidnight(now);
  } else if (status === 529 || status === 503 || type === "overloaded_error" || /overloaded|service_unavailable|unavailable/.test(code)) kind = "overloaded";
  else if (status === 408 || status === 504 || type === "timeout_error" || /deadline_exceeded|timeout/.test(code)) kind = "connection";
  else if (status !== undefined && status >= 500) kind = "server_error";
  else if (
    status === 413 ||
    ((status === 400 || status === 422 || status === undefined || type === "invalid_request_error") && (UNSUPPORTED_CODES.test(code) || UNSUPPORTED_CODES.test(type) || UNSUPPORTED_WORDING.test(e.message ?? "")))
  )
    kind = "unsupported_by_provider";
  else if (status === 400 || status === 415 || status === 422 || type === "invalid_request_error" || /invalid_request|failed_precondition|invalid_argument|parameter_unknown/.test(code)) kind = "bad_request";
  else kind = "other";

  return new AiProviderError(messageFor(providerName, kind, status), TRANSIENT_KINDS.has(kind), status, kind, retryAfterMs);
}

/** Milliseconds until the next 00:00 in America/Los_Angeles (Gemini daily quotas reset then). */
export function msUntilPacificMidnight(now = Date.now()): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(now));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0) % 24;
  const secondsToday = n("hour") * 3600 + Number(parts.find((p) => p.type === "minute")?.value ?? 0) * 60 + Number(parts.find((p) => p.type === "second")?.value ?? 0);
  return Math.max(60_000, (24 * 3600 - secondsToday) * 1000);
}

export function messageFor(p: string, kind: AiErrorKind, status?: number): string {
  switch (kind) {
    case "insufficient_credit":
      return `${p} says this credential is out of credit or over its spend limit.`;
    case "invalid_auth":
      return status === 403 ? `${p} refused this key (permission denied).` : `${p} rejected this API key.`;
    case "model_unavailable":
      return `The model is not available to this ${p} credential.`;
    case "rate_limited":
      return `${p} rate limit reached for this credential.`;
    case "overloaded":
      return `${p} is overloaded right now.`;
    case "server_error":
      return `${p} had a server error${status ? ` (${status})` : ""}.`;
    case "connection":
      return `Could not reach ${p}.`;
    case "refused":
      return `${p} blocked this request for safety reasons.`;
    case "unsupported_by_provider":
      return `${p} cannot take this request (too long for the model, too large, or an unsupported option); trying the next credential.`;
    case "bad_request":
      return `${p} refused the request as invalid.`;
    case "cancelled":
      return "The AI call was cancelled.";
    default:
      return `${p} error${status ? ` ${status}` : ""}.`;
  }
}

/** Read the fields we classify on from an SDK error object (Anthropic, OpenAI and Gemini expose them as properties). */
export function httpErrorFields(err: unknown): HttpErrorLike {
  const e = (err ?? {}) as Record<string, unknown>;
  const body = (e.error && typeof e.error === "object" ? e.error : null) as Record<string, unknown> | null;
  const inner = ((body && typeof body.error === "object" && body.error) || body) as Record<string, unknown> | null;
  const details = (inner && typeof inner.details === "object" && !Array.isArray(inner.details) && inner.details) as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  // Google RPC error details (Gemini): a list of typed objects; QuotaFailure names the quota that
  // ran out, RetryInfo carries the wait ("35s", "1.5s").
  const list = (inner && Array.isArray(inner.details) ? inner.details : []) as Record<string, unknown>[];
  const quotaIds: string[] = [];
  let retryDelayMs: number | undefined;
  for (const d of list) {
    if (!d || typeof d !== "object") continue;
    const violations = Array.isArray(d.violations) ? (d.violations as Record<string, unknown>[]) : [];
    for (const v of violations) if (v && typeof v.quotaId === "string") quotaIds.push(v.quotaId);
    const delay = str(d.retryDelay);
    const m = delay ? /^(\d+(?:\.\d+)?)s$/.exec(delay.trim()) : null;
    if (m) retryDelayMs = clampRetry(Number(m[1]) * 1000);
  }
  const status = typeof e.status === "number" ? e.status : typeof e.statusCode === "number" ? e.statusCode : undefined;
  return {
    status,
    headers: e.headers,
    message: [str(e.message) ?? "", str(inner?.message) ?? ""].join(" "),
    type: str(e.type) ?? str(inner?.type) ?? null,
    code: str(e.code) ?? str(inner?.code) ?? str(inner?.status) ?? null,
    errorCode: str(details?.error_code) ?? null,
    ...(quotaIds.length ? { quotaIds } : {}),
    ...(retryDelayMs !== undefined ? { retryDelayMs } : {}),
  };
}
