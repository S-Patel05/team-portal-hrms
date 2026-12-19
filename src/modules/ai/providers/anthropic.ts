import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { NormalizedUsage } from "../cost";
import { effortFor, modelCapabilities } from "../models";
import { classifyHttpError, httpErrorFields, messageFor } from "./classify";
import { withoutAmbientEnv } from "./ambient";
import { AiProviderError, type AiContentPart, type AiProvider, type GenerateRequest, type GenerateResult, type UsageIteration } from "./types";

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

type BetaContent = Anthropic.Beta.BetaContentBlockParam;

function toContent(content: string | AiContentPart[]): string | BetaContent[] {
  if (typeof content === "string") return content;
  // Documents and images go BEFORE text (Anthropic guidance for document Q&A).
  const media = content.filter((p) => p.type !== "text");
  const text = content.filter((p) => p.type === "text");
  return [...media, ...text].map((p): BetaContent => {
    if (p.type === "pdf") {
      return { type: "document", source: { type: "base64", media_type: "application/pdf", data: p.base64 }, title: p.filename };
    }
    if (p.type === "image") {
      return { type: "image", source: { type: "base64", media_type: p.mediaType, data: p.base64 } };
    }
    return { type: "text", text: p.text };
  });
}

function usageOf(u: {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number | null;
  cache_creation_input_tokens: number | null;
  cache_creation: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number } | null;
}): NormalizedUsage {
  const w5 = u.cache_creation?.ephemeral_5m_input_tokens;
  const w1 = u.cache_creation?.ephemeral_1h_input_tokens;
  return {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWrite5mTokens: w5 ?? (w1 === undefined ? (u.cache_creation_input_tokens ?? 0) : 0),
    cacheWrite1hTokens: w1 ?? 0,
    thinkingTokens: 0,
  };
}

/**
 * Anthropic adapter (contract §1): adaptive thinking (cannot be disabled on Opus 5.5),
 * explicit `output_config.effort`, streaming with `finalMessage()`, structured outputs via
 * `output_config.format` (flat JSON Schema), PDF document blocks, prompt caching on the
 * stable system prefix, refusal handling with the server-side fallback, and no
 * temperature / top_p / prefill / forced tool_choice.
 */
export interface AnthropicClientOptions {
  /** Console API key (the SDK sends it as `Authorization: Bearer`; see `keyHeader` for proxies). */
  apiKey?: string;
  /**
   * Compatible endpoints only: send `apiKey` in an `x-api-key` header instead of the SDK's
   * Authorization header (what most Anthropic-compatible proxies expect). Default for a proxy.
   */
  keyHeader?: "x-api-key" | "authorization";
  /** Bearer token, for an Anthropic-compatible endpoint that expects `Authorization: Bearer`. */
  authToken?: string;
  /** Anthropic-compatible endpoint (corporate proxy). Default: the Anthropic API. */
  baseURL?: string;
  /** SDK-level retries before the error reaches the credential chain. */
  maxRetries?: number;
  /** Ask for the server-side refusal fallback (first-party API only; proxies may reject the beta). */
  serverFallback?: boolean;
}

export const ANTHROPIC_API_URL = "https://api.anthropic.com";

export class AnthropicProvider implements AiProvider {
  readonly id = "anthropic" as const;
  private readonly client: Anthropic;
  private readonly flavor: "anthropic" | "compatible";
  private readonly serverFallback: boolean;

  constructor(opts: string | AnthropicClientOptions) {
    const o: AnthropicClientOptions = typeof opts === "string" ? { apiKey: opts } : opts;
    this.flavor = o.baseURL ? "compatible" : "anthropic";
    this.serverFallback = o.serverFallback ?? !o.baseURL;
    // Credentials and the base URL are ALWAYS passed explicitly (exactly one of apiKey / authToken),
    // so the SDK never falls back to environment variables (ANTHROPIC_BASE_URL included), config
    // profiles or any on-disk sign-in. maxRetries covers 408/409/429/5xx with backoff + retry-after;
    // the chain sets it to 0 so failover is immediate.
    // The SDK (1.12) sends an API key as `Authorization: Bearer` and never as x-api-key, so a proxy
    // that wants x-api-key gets the key in that header and the Authorization header removed.
    // Environment variables the SDK would otherwise merge in (ANTHROPIC_CUSTOM_HEADERS, ANTHROPIC_LOG)
    // are hidden while the client is built. A proxy may not redirect: the prompt is never re-sent.
    const xApiKey = Boolean(o.baseURL) && !o.authToken && (o.keyHeader ?? "x-api-key") === "x-api-key";
    this.client = withoutAmbientEnv(
      () =>
        new Anthropic({
          ...(o.authToken ? { authToken: o.authToken, apiKey: null } : { apiKey: o.apiKey ?? "" }),
          baseURL: o.baseURL ?? ANTHROPIC_API_URL,
          maxRetries: o.maxRetries ?? 3,
          timeout: 15 * 60 * 1000,
          logLevel: "warn",
          ...(xApiKey ? { defaultHeaders: { "x-api-key": o.apiKey ?? "", Authorization: null } } : {}),
          ...(o.baseURL ? { fetchOptions: { redirect: "error" as const } } : {}),
        }),
    );
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const system: Anthropic.Beta.BetaTextBlockParam[] = req.system.map((s) => ({
      type: "text",
      text: s.text,
      ...(s.cache ? { cache_control: { type: "ephemeral" as const, ttl: s.cache } } : {}),
    }));
    const messages: Anthropic.Beta.BetaMessageParam[] = req.messages.map((m) => ({ role: m.role, content: toContent(m.content) }));
    if (messages[messages.length - 1]?.role !== "user") throw new AiProviderError("The request must end with a user turn (no assistant prefill).", false);
    const caps = modelCapabilities(req.model);
    const useFallback = caps.serverFallback && this.serverFallback;
    // Only what the model accepts: adaptive thinking on 4.6+ (never "disabled"/budget_tokens), effort
    // set explicitly (Opus 5.5 defaults to medium) and clamped to the model's levels.
    const effort = effortFor(req.model, req.effort);
    const outputConfig = {
      ...(effort ? { effort } : {}),
      ...(req.jsonSchema ? { format: { type: "json_schema" as const, schema: req.jsonSchema.schema } } : {}),
    };

    try {
      const stream = this.client.beta.messages.stream(
        {
          model: req.model,
          max_tokens: req.maxOutputTokens,
          ...(caps.adaptiveThinking ? { thinking: { type: "adaptive" as const } } : {}),
          ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
          system,
          messages,
          ...(useFallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
        },
        { signal: req.signal },
      );
      if (req.onText) stream.on("text", (delta) => req.onText!(delta));
      const msg = await stream.finalMessage();

      // Text blocks in order. After a mid-stream server-side fallback the content holds the declined
      // model's partial text, a `fallback` block, then the fallback model's continuation of that
      // partial, so joining every text block yields the complete answer.
      const text = msg.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      const fellBack = msg.content.some((b) => b.type === "fallback");
      const thinking = msg.usage.output_tokens_details?.thinking_tokens ?? 0;
      const iterations: UsageIteration[] = [];
      // Billing source of truth: one entry per sampling attempt (a declined attempt and its fallback are
      // billed separately, each at its own model's rates); compaction/advisor entries are not ours.
      const its = (msg.usage.iterations ?? []).filter((i) => i.type === "message" || i.type === "fallback_message");
      if (its.length > 0) {
        for (const it of its) {
          const iu = it as Anthropic.Beta.BetaMessageIterationUsage | Anthropic.Beta.BetaFallbackMessageIterationUsage;
          iterations.push({
            model: iu.model ?? req.model,
            usage: usageOf(iu),
            fallback: iu.type === "fallback_message",
          });
        }
        // Top-level usage covers only the attempt that produced the message: its thinking belongs to the last entry.
        iterations[iterations.length - 1].usage.thinkingTokens = thinking;
      } else {
        const usage = usageOf(msg.usage);
        usage.thinkingTokens = thinking;
        iterations.push({ model: msg.model, usage, ...(fellBack ? { fallback: true } : {}) });
      }

      const stopReason =
        msg.stop_reason === "end_turn" || msg.stop_reason === "stop_sequence"
          ? "end"
          : msg.stop_reason === "max_tokens"
            ? "max_tokens"
            : msg.stop_reason === "refusal"
              ? "refusal"
              : "other";
      return {
        provider: "anthropic",
        model: msg.model,
        text,
        stopReason,
        refusal:
          stopReason === "refusal"
            ? { category: msg.stop_details?.category ?? null, explanation: msg.stop_details?.explanation ?? null }
            : undefined,
        iterations,
        requestId: stream.request_id ?? null,
        raw: msg.content,
      };
    } catch (err) {
      throw mapAnthropicError(err, this.flavor);
    }
  }
}

/**
 * Typed error chain → safe, classified error (never echoes request config, payloads or keys).
 * The kind drives the credential chain: failover, cool-down (Retry-After) or "needs attention".
 */
export function mapAnthropicError(err: unknown, flavor: "anthropic" | "compatible" = "anthropic"): Error {
  const name = flavor === "anthropic" ? "Anthropic" : "The Anthropic-compatible endpoint";
  if (err instanceof AiProviderError) return err;
  if (err instanceof Anthropic.APIUserAbortError) return new AiProviderError("The AI call was cancelled.", false, undefined, "cancelled");
  if (err instanceof Anthropic.APIConnectionError) return new AiProviderError(messageFor(name, "connection"), true, undefined, "connection");
  if (err instanceof Anthropic.APIError) return classifyHttpError(flavor, name, httpErrorFields(err));
  return err instanceof Error ? err : new Error(String(err));
}
