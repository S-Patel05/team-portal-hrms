/**
 * AiProvider port (ARCHITECTURE §5.1). One narrow interface; Anthropic is the default adapter,
 * OpenAI, Google Gemini and xAI Grok sit behind the same port, and the Fake provider is
 * deterministic for dev/tests. Provider calls happen ONLY in the worker (keys are decrypted there).
 */
import type { NormalizedUsage } from "../cost";
import type { AiEffort, AiProviderId } from "../types";

export type AiContentPart =
  | { type: "text"; text: string }
  /** Base64 PDF (Anthropic document block / OpenAI input_file / Gemini document; xAI gets its text). */
  | { type: "pdf"; base64: string; filename: string }
  | { type: "image"; base64: string; mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp" };

export interface AiMessage {
  role: "user" | "assistant";
  content: string | AiContentPart[];
}

export interface AiSystemPart {
  text: string;
  /** Mark the end of a stable prefix for prompt caching (Anthropic). */
  cache?: "5m" | "1h";
}

export interface AiJsonSchema {
  /** Identifier used by providers that need a name (OpenAI). */
  name: string;
  /** Flat JSON Schema (no recursion; every object has additionalProperties:false). */
  schema: Record<string, unknown>;
}

export interface GenerateRequest {
  model: string;
  effort: AiEffort;
  maxOutputTokens: number;
  system: AiSystemPart[];
  messages: AiMessage[];
  /** Structured output (Anthropic `output_config.format`, OpenAI/xAI `text.format`, Gemini `response_format`). */
  jsonSchema?: AiJsonSchema;
  /** Streaming text deltas (cosmetic; the final message is the source of truth). */
  onText?: (delta: string) => void;
  /**
   * The credential chain is starting another attempt after one that already streamed text (failover,
   * or a structured answer asked for again): discard the text streamed so far. Never called before
   * the first attempt, nor when nothing was streamed.
   */
  onRestart?: () => void;
  signal?: AbortSignal;
  /** Deterministic output for the fake provider (dev/tests). */
  fake?: (req: GenerateRequest) => string;
}

export interface UsageIteration {
  model: string;
  usage: NormalizedUsage;
  /** True for the iteration served by a refusal fallback model. */
  fallback?: boolean;
}

export interface GenerateResult {
  provider: AiProviderId;
  /** Model that produced the final answer (may differ after a refusal fallback). */
  model: string;
  text: string;
  stopReason: "end" | "max_tokens" | "refusal" | "other";
  refusal?: { category: string | null; explanation: string | null };
  /** One entry per billed model iteration (a fallback adds one). */
  iterations: UsageIteration[];
  requestId: string | null;
  /** Raw assistant content as returned by the provider (persisted for audit/replay). */
  raw: unknown;
  /** Inputs the provider cannot take that the adapter adapted (e.g. "PDF sent as extracted text"). */
  degraded?: string[];
}

export interface AiProvider {
  readonly id: AiProviderId;
  generate(req: GenerateRequest): Promise<GenerateResult>;
}

/**
 * What went wrong, as the credential chain sees it. Every adapter maps its SDK's errors onto these
 * classes (`./classify.ts`), so the chain never reads provider payloads:
 *  - temporary for this credential, fail over and cool it down: `rate_limited` (Retry-After when
 *    sent), `overloaded`, `server_error`, `connection`, `insufficient_credit` (credit or quota
 *    used up, spend limit reached);
 *  - permanent for this credential, fail over and flag it "needs attention": `invalid_auth`;
 *  - this credential cannot serve this model, fail over without blaming the key: `model_unavailable`;
 *  - this PROVIDER cannot take this request (context too long for its model, payload too large,
 *    a schema keyword or parameter it does not support), another provider may: fail over, no
 *    cool-down: `unsupported_by_provider`;
 *  - the request itself is the problem, so another credential would fail the same way, stop:
 *    `bad_request`, `refused` (safety block), `cancelled`, `other`.
 */
export type AiErrorKind =
  | "rate_limited"
  | "overloaded"
  | "server_error"
  | "connection"
  | "insufficient_credit"
  | "invalid_auth"
  | "model_unavailable"
  | "unsupported_by_provider"
  | "refused"
  | "bad_request"
  | "cancelled"
  | "other";

/** Error kinds after which the chain tries the next credential. */
export const FAILOVER_KINDS: ReadonlySet<AiErrorKind> = new Set(["rate_limited", "overloaded", "server_error", "connection", "insufficient_credit", "invalid_auth", "model_unavailable", "unsupported_by_provider"]);

/** Kinds that clear up by themselves: a later retry of the whole call may succeed. */
export const TRANSIENT_KINDS: ReadonlySet<AiErrorKind> = new Set(["rate_limited", "overloaded", "server_error", "connection"]);

/** Provider failure with a user-safe message (keys and payloads never included). */
export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
    readonly kind: AiErrorKind = retryable ? "server_error" : "other",
    /** From the provider's Retry-After header, or a known reset time (a daily quota). */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

/** Retry-After (seconds or HTTP date) or retry-after-ms from SDK error headers. Bounded to 24 h. */
export function retryAfterFrom(headers: unknown, now = Date.now()): number | undefined {
  const get = (name: string): string | null => {
    if (!headers) return null;
    if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name);
    const rec = headers as Record<string, unknown>;
    const v = rec[name] ?? rec[name.toLowerCase()];
    return typeof v === "string" ? v : null;
  };
  const ms = get("retry-after-ms");
  if (ms && /^\d+(\.\d+)?$/.test(ms.trim())) return clampRetry(Number(ms));
  const ra = get("retry-after");
  if (!ra) return undefined;
  if (/^\d+(\.\d+)?$/.test(ra.trim())) return clampRetry(Number(ra) * 1000);
  const at = Date.parse(ra);
  return Number.isNaN(at) ? undefined : clampRetry(at - now);
}

export function clampRetry(ms: number): number | undefined {
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  return Math.min(ms, 24 * 60 * 60_000);
}
