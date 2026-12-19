import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { NormalizedUsage } from "../cost";
import type { AiEffort } from "../types";
import { classifyHttpError, httpErrorFields, messageFor } from "./classify";
import { AiProviderError, type AiContentPart, type AiProvider, type GenerateRequest, type GenerateResult } from "./types";

export const GEMINI_API_URL = "https://generativelanguage.googleapis.com";
const NAME = "Google Gemini";

/** Thinking levels per Gemini model (research 2026-11-25): carbon/argon low…high, neon/hydrogen add xhigh. */
export function thinkingLevelFor(model: string, wanted: AiEffort): "low" | "medium" | "high" | "xhigh" {
  const m = model.toLowerCase().replace(/^models\//, "");
  const allowed = /^gemini-4-(neon|hydrogen)/.test(m) ? ["low", "medium", "high", "xhigh"] : ["low", "medium", "high"];
  const order: AiEffort[] = ["low", "medium", "high", "xhigh", "max"];
  for (let i = order.indexOf(wanted); i >= 0; i--) if (allowed.includes(order[i])) return order[i] as "low" | "medium" | "high" | "xhigh";
  return "low";
}

type Content = { type: "text"; text: string } | { type: "document"; data: string; mime_type: string } | { type: "image"; data: string; mime_type: string };
type Step = { type: "user_input"; content: Content[] } | { type: "model_output"; content: Content[] };

function toContent(content: string | AiContentPart[]): Content[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  // Documents and images first, then the question (same order as the Anthropic adapter).
  const media = content.filter((p) => p.type !== "text");
  const text = content.filter((p) => p.type === "text");
  return [...media, ...text].map((p): Content => {
    if (p.type === "pdf") return { type: "document", data: p.base64, mime_type: "application/pdf" };
    if (p.type === "image") return { type: "image", data: p.base64, mime_type: p.mediaType };
    return { type: "text", text: p.text };
  });
}

interface GeminiUsage {
  total_input_tokens?: number;
  total_cached_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
  total_tool_use_tokens?: number;
}

/**
 * total_input_tokens includes cached tokens; thought tokens are reported separately from output but
 * billed at the output price, so they are added to output (our `thinkingTokens` is a subset of it).
 */
export function geminiUsage(u: GeminiUsage | undefined): NormalizedUsage {
  const cached = u?.total_cached_tokens ?? 0;
  const thought = u?.total_thought_tokens ?? 0;
  return {
    inputTokens: Math.max(0, (u?.total_input_tokens ?? 0) - cached) + (u?.total_tool_use_tokens ?? 0),
    outputTokens: (u?.total_output_tokens ?? 0) + thought,
    cacheReadTokens: cached,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    thinkingTokens: thought,
  };
}

const SAFETY = /safety|prohibited|recitation|spii|blocklist|blocked|image_/i;

/**
 * Google Gemini adapter on the Interactions API (`@google/genai`, Google's recommended API for new
 * work): streamed (non-streamed Gemini 4 output is capped lower, and the SDK continues long decodes
 * across hops automatically), `thinking_level` from the task's effort (thinking cannot be turned
 * off), JSON-schema output via `response_format`, PDFs and images inline, `store: false` (Gemini
 * keeps interactions for 55 days by default), SDK retries off so the chain decides failover.
 */
export class GeminiProvider implements AiProvider {
  readonly id = "gemini" as const;
  private readonly client: GoogleGenAI;

  constructor(opts: string | { apiKey: string }) {
    const o = typeof opts === "string" ? { apiKey: opts } : opts;
    // Key, backend and base URL explicit: never GEMINI_API_KEY / GOOGLE_API_KEY / GOOGLE_GEMINI_BASE_URL / Vertex ADC.
    this.client = new GoogleGenAI({ apiKey: o.apiKey, vertexai: false, httpOptions: { baseUrl: GEMINI_API_URL, timeout: 15 * 60 * 1000 } });
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const input: Step[] = req.messages.map((m) => ({ type: m.role === "user" ? "user_input" : "model_output", content: toContent(m.content) }));
    if (req.messages[req.messages.length - 1]?.role !== "user") throw new AiProviderError("The request must end with a user turn.", false, undefined, "bad_request");
    const system = req.system.map((s) => s.text).join("\n\n");
    let text = "";
    const usage: GeminiUsage = {};
    let status: string | undefined;
    let model = req.model;
    let id: string | null = null;
    try {
      const stream = await this.client.interactions.create(
        {
          model: req.model,
          input: input as never,
          ...(system ? { system_instruction: system } : {}),
          generation_config: { max_output_tokens: req.maxOutputTokens, thinking_level: thinkingLevelFor(req.model, req.effort) },
          ...(req.jsonSchema ? { response_format: { type: "text" as const, mime_type: "application/json", schema: req.jsonSchema.schema } } : {}),
          store: false,
          stream: true,
        },
        { retries: { strategy: "none" }, fetch_options: { signal: req.signal } },
      );
      for await (const ev of stream) {
        if (ev.event_type === "step.delta") {
          const d = ev.delta as { type: string; text?: string };
          if (d.type === "text" && d.text) {
            text += d.text;
            req.onText?.(d.text);
          }
        } else if (ev.event_type === "interaction.completed") {
          // With automatic continuation every hop completes separately: sum their usage.
          const u = (ev.interaction.usage ?? {}) as GeminiUsage;
          for (const k of ["total_input_tokens", "total_cached_tokens", "total_output_tokens", "total_thought_tokens", "total_tool_use_tokens"] as const) usage[k] = (usage[k] ?? 0) + (u[k] ?? 0);
          status = ev.interaction.status;
          model = ev.interaction.model ?? model;
          id = ev.interaction.id ?? id;
        } else if (ev.event_type === "error") {
          const code = ev.error?.code ?? "";
          if (SAFETY.test(code)) {
            status = "blocked";
          } else {
            throw classifyHttpError("gemini", NAME, { code, message: ev.error?.message ?? "" });
          }
        }
      }
    } catch (err) {
      throw mapGeminiError(err);
    }
    const stopReason = status === "blocked" ? "refusal" : status === "completed" ? "end" : status === "incomplete" ? "max_tokens" : "other";
    return {
      provider: "gemini",
      model,
      text,
      stopReason,
      refusal: stopReason === "refusal" ? { category: "safety", explanation: null } : undefined,
      iterations: [{ model, usage: geminiUsage(usage) }],
      requestId: id,
      raw: [{ type: "text", text }],
    };
  }
}

/** SDK error → safe, classified error (the Interactions client's errors carry status, headers and a {code, message} body). */
export function mapGeminiError(err: unknown): Error {
  if (err instanceof AiProviderError) return err;
  const e = err as { name?: string; status?: unknown; cause?: unknown } | null;
  const name = e?.name ?? "";
  if (name === "AbortError" || name === "RequestAbortedError" || name === "APIUserAbortError") return new AiProviderError("The AI call was cancelled.", false, undefined, "cancelled");
  if (/ConnectionError|RequestTimeoutError|TimeoutError|FetchError/.test(name) || (e && typeof e.status !== "number" && e.cause instanceof Error && /fetch|socket|ECONN|ENOTFOUND/i.test(e.cause.message)))
    return new AiProviderError(messageFor(NAME, "connection"), true, undefined, "connection");
  if (e && (typeof e.status === "number" || typeof (e as { statusCode?: unknown }).statusCode === "number")) return classifyHttpError("gemini", NAME, httpErrorFields(err));
  if (name === "ContinuationInterruptedError") return new AiProviderError(messageFor(NAME, "connection"), true, undefined, "connection");
  return err instanceof Error ? err : new Error(String(err));
}
