import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Contract tests for the OpenAI, xAI (OpenAI-compatible Responses API) and Google Gemini
 * (Interactions API) adapters: the SDKs are mocked, so we capture the exact request each adapter
 * sends, feed back recorded-shape responses, and check usage mapping and error classification
 * without network or a key.
 */

const openaiCalls: { options: Record<string, unknown>; body: Record<string, unknown>; reqOpts: Record<string, unknown> }[] = [];
let openaiResponse: Record<string, unknown> = {};
let openaiThrow: unknown = null;

vi.mock("openai", () => {
  class APIError extends Error {
    status?: number;
    headers?: unknown;
    error?: unknown;
    code?: string | null;
    type?: string | null;
    constructor(status?: number, error?: Record<string, unknown>, message = "api error", headers?: unknown) {
      super(message);
      this.status = status;
      this.error = error;
      this.headers = headers;
      this.code = (error?.code as string) ?? null;
      this.type = (error?.type as string) ?? null;
    }
  }
  class OpenAI {
    static APIError = APIError;
    static APIUserAbortError = class extends APIError {};
    static APIConnectionError = class extends APIError {};
    responses = {
      stream: (body: Record<string, unknown>, reqOpts: Record<string, unknown>) => {
        openaiCalls.push({ options: this.options, body, reqOpts });
        const handlers: ((e: { delta: string }) => void)[] = [];
        return {
          on: (ev: string, fn: (e: { delta: string }) => void) => {
            if (ev === "response.output_text.delta") handlers.push(fn);
          },
          finalResponse: async () => {
            if (openaiThrow) throw openaiThrow;
            handlers.forEach((h) => h({ delta: "{" }));
            return openaiResponse;
          },
        };
      },
    };
    constructor(public readonly options: Record<string, unknown>) {}
  }
  return { default: OpenAI };
});

const geminiCalls: { options: Record<string, unknown>; params: Record<string, unknown>; reqOpts: Record<string, unknown> }[] = [];
let geminiEvents: Record<string, unknown>[] = [];
let geminiThrow: unknown = null;

vi.mock("@google/genai", () => {
  class GoogleGenAI {
    interactions = {
      create: async (params: Record<string, unknown>, reqOpts: Record<string, unknown>) => {
        geminiCalls.push({ options: this.options, params, reqOpts });
        if (geminiThrow) throw geminiThrow;
        const events = geminiEvents;
        return {
          async *[Symbol.asyncIterator]() {
            for (const e of events) yield e;
          },
        };
      },
    };
    constructor(public readonly options: Record<string, unknown>) {}
  }
  return { GoogleGenAI };
});

const SCHEMA = {
  name: "answer",
  schema: { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" }, note: { type: "string" } }, required: ["ok"] },
};

async function openaiError(status: number, error: Record<string, unknown>, headers?: Record<string, string>) {
  const OpenAI = (await import("openai")).default as unknown as { APIError: new (s: number, e: Record<string, unknown>, m: string, h?: unknown) => Error };
  return new OpenAI.APIError(status, error, `${status} ${String(error.message ?? "")}`, headers ? new Headers(headers) : undefined);
}

beforeEach(() => {
  openaiCalls.length = 0;
  geminiCalls.length = 0;
  openaiThrow = null;
  geminiThrow = null;
});

describe("OpenAI adapter (Responses API)", () => {
  it("sends store:false, explicit key/base URL, reasoning effort and a strict schema; maps cached, cache-write and reasoning tokens", async () => {
    openaiResponse = {
      id: "resp_1",
      model: "gpt-6.2-astra",
      status: "completed",
      output_text: '{"ok":true,"note":null}',
      output: [{ type: "message", content: [{ type: "output_text", text: '{"ok":true,"note":null}' }] }],
      usage: {
        input_tokens: 10_000,
        input_tokens_details: { cached_tokens: 6_000, cache_write_tokens: 1_000, cache_write_tokens_details: { ttl_30m_tokens: 700, ttl_12h_tokens: 300 } },
        output_tokens: 900,
        output_tokens_details: { reasoning_tokens: 400 },
      },
    };
    const { OpenAIProvider } = await import("@/modules/ai/providers/openai");
    const deltas: string[] = [];
    const res = await new OpenAIProvider({ apiKey: "sk-test", maxRetries: 0 }).generate({
      model: "gpt-6.2-astra",
      effort: "max",
      maxOutputTokens: 32_000,
      system: [{ text: "rules" }],
      messages: [{ role: "user", content: [{ type: "text", text: "Read" }, { type: "pdf", base64: "JVBERi0=", filename: "a.pdf" }, { type: "image", base64: "AAAA", mediaType: "image/webp" }] }],
      jsonSchema: SCHEMA,
      onText: (d) => deltas.push(d),
    });
    const call = openaiCalls[0];
    expect(call.options).toMatchObject({ apiKey: "sk-test", baseURL: "https://api.openai.com/v1", maxRetries: 0 });
    expect(call.body).toMatchObject({ model: "gpt-6.2-astra", store: false, max_output_tokens: 32_000, reasoning: { effort: "max" }, instructions: "rules" });
    const format = (call.body.text as { format: { type: string; strict: boolean; schema: { required: string[]; properties: Record<string, { type: unknown }> } } }).format;
    expect(format).toMatchObject({ type: "json_schema", strict: true });
    expect(format.schema.required).toEqual(["ok", "note"]); // strict: every property required…
    expect(format.schema.properties.note.type).toEqual(["string", "null"]); // …optional ones nullable
    const content = ((call.body.input as { content: { type: string }[] }[])[0]).content.map((c) => c.type);
    expect(content).toEqual(["input_text", "input_file", "input_image"]);
    expect(deltas).toEqual(["{"]);
    expect(JSON.parse(res.text)).toEqual({ ok: true }); // the forced null for the optional field is dropped again
    expect(res).toMatchObject({ provider: "openai", model: "gpt-6.2-astra", stopReason: "end", requestId: "resp_1" });
    expect(res.iterations[0].usage).toEqual({ inputTokens: 3_000, outputTokens: 900, cacheReadTokens: 6_000, cacheWrite5mTokens: 700, cacheWrite1hTokens: 300, thinkingTokens: 400 });
  });

  it("detects refusals and truncation, and clamps effort for older models", async () => {
    const { OpenAIProvider } = await import("@/modules/ai/providers/openai");
    openaiResponse = { id: "r", model: "gpt-5", status: "completed", output_text: "", output: [{ type: "message", content: [{ type: "refusal", refusal: "No." }] }], usage: null };
    const p = new OpenAIProvider({ apiKey: "sk-test" });
    const refused = await p.generate({ model: "gpt-5", effort: "xhigh", maxOutputTokens: 100, system: [], messages: [{ role: "user", content: "q" }] });
    expect(refused.stopReason).toBe("refusal");
    expect(openaiCalls[0].body.reasoning).toEqual({ effort: "high" });
    openaiResponse = { id: "r", model: "gpt-5", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output_text: "{", output: [], usage: null };
    expect((await p.generate({ model: "gpt-5", effort: "low", maxOutputTokens: 100, system: [], messages: [{ role: "user", content: "q" }] })).stopReason).toBe("max_tokens");
  });

  it("classifies errors for the chain: rate limits with Retry-After, spend caps as credit (no retry), overload, auth, model, bad request", async () => {
    const { OpenAIProvider } = await import("@/modules/ai/providers/openai");
    const p = new OpenAIProvider({ apiKey: "sk-test" });
    const kindOf = async (err: unknown) => {
      openaiThrow = err;
      try {
        await p.generate({ model: "gpt-6.2-astra", effort: "low", maxOutputTokens: 100, system: [], messages: [{ role: "user", content: "q" }] });
        return null;
      } catch (e) {
        return e as { kind: string; retryable: boolean; retryAfterMs?: number; message: string };
      }
    };
    const rl = await kindOf(await openaiError(429, { type: "requests", code: "rate_limit_exceeded", message: "slow down" }, { "retry-after": "7" }));
    expect(rl).toMatchObject({ kind: "rate_limited", retryable: true, retryAfterMs: 7000 });
    expect(await kindOf(await openaiError(429, { type: "insufficient_quota", code: "credit_balance_exhausted", message: "You exceeded your current quota" }))).toMatchObject({ kind: "insufficient_credit", retryable: false });
    expect(await kindOf(await openaiError(429, { type: "insufficient_quota", code: "project_spend_limit_exceeded" }))).toMatchObject({ kind: "insufficient_credit" });
    expect(await kindOf(await openaiError(503, { type: "service_unavailable_error", code: "server_is_overloaded" }))).toMatchObject({ kind: "overloaded", retryable: true });
    expect(await kindOf(await openaiError(500, { type: "server_error" }))).toMatchObject({ kind: "server_error", retryable: true });
    expect(await kindOf(await openaiError(401, { code: "invalid_api_key", message: "Incorrect API key provided: sk-abc…xyz" }))).toMatchObject({ kind: "invalid_auth", retryable: false });
    expect(await kindOf(await openaiError(404, { code: "model_not_found" }))).toMatchObject({ kind: "model_unavailable" });
    // Provider-specific limits fail over (another provider may take the request); a malformed request stops.
    expect(await kindOf(await openaiError(400, { code: "invalid_json_schema" }))).toMatchObject({ kind: "unsupported_by_provider", retryable: false });
    expect(await kindOf(await openaiError(400, { type: "invalid_request_error", code: "context_length_exceeded", message: "This model's maximum context length is 400000 tokens." }))).toMatchObject({ kind: "unsupported_by_provider" });
    expect(await kindOf(await openaiError(400, { type: "invalid_request_error", code: "unsupported_parameter", message: "Unsupported parameter: 'reasoning.effort' is not supported with this model." }))).toMatchObject({ kind: "unsupported_by_provider" });
    expect(await kindOf(await openaiError(400, { type: "invalid_request_error", code: "invalid_value", message: "Invalid value for 'input'." }))).toMatchObject({ kind: "bad_request", retryable: false });
    const auth = await kindOf(await openaiError(401, { code: "invalid_api_key", message: "Incorrect API key provided: sk-abc…xyz" }));
    expect(auth!.message).not.toMatch(/sk-abc/); // provider text never copied
    const OpenAI = (await import("openai")).default as unknown as { APIConnectionError: new () => Error };
    expect(await kindOf(new OpenAI.APIConnectionError())).toMatchObject({ kind: "connection", retryable: true });
  });
});

describe("xAI adapter (OpenAI-compatible Responses API at api.x.ai)", () => {
  it("targets api.x.ai, sends store:false, extracts PDF text locally, keeps PNG/JPEG only, clamps effort to Grok's levels", async () => {
    openaiResponse = { id: "x1", model: "grok-4.7", status: "completed", output_text: "ok", output: [], usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 20 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 10 } } };
    const { OpenAIProvider } = await import("@/modules/ai/providers/openai");
    const pdfToText = vi.fn(async () => "Extracted brief text");
    const res = await new OpenAIProvider({ apiKey: "xai-test", flavor: "xai", maxRetries: 0, pdfToText }).generate({
      model: "grok-4.7",
      effort: "max",
      maxOutputTokens: 1000,
      system: [],
      messages: [{ role: "user", content: [{ type: "pdf", base64: "JVBERi0=", filename: "brief.pdf" }, { type: "image", base64: "AAAA", mediaType: "image/gif" }, { type: "image", base64: "BBBB", mediaType: "image/png" }, { type: "text", text: "q" }] }],
    });
    const call = openaiCalls[0];
    expect(call.options).toMatchObject({ apiKey: "xai-test", baseURL: "https://api.x.ai/v1", maxRetries: 0 });
    expect(call.body).toMatchObject({ store: false, reasoning: { effort: "xhigh" } });
    const parts = (call.body.input as { content: { type: string; text?: string }[] }[])[0].content;
    expect(parts.map((p) => p.type)).toEqual(["input_text", "input_text", "input_image", "input_text"]);
    expect(parts[0].text).toContain("Extracted brief text");
    expect(pdfToText).toHaveBeenCalledWith("JVBERi0=", "brief.pdf");
    expect(res.provider).toBe("xai");
    expect(res.degraded).toEqual(expect.arrayContaining(["PDF sent as extracted text"]));
    expect(res.iterations[0].usage).toMatchObject({ inputTokens: 80, cacheReadTokens: 20, outputTokens: 30, thinkingTokens: 10 });
  });

  it("classifies xAI's 403 'used all available credits' as out of credit, other 403s as a rejected key", async () => {
    const { OpenAIProvider } = await import("@/modules/ai/providers/openai");
    const p = new OpenAIProvider({ apiKey: "xai-test", flavor: "xai" });
    const run = async () => {
      try {
        await p.generate({ model: "grok-4.7", effort: "low", maxOutputTokens: 10, system: [], messages: [{ role: "user", content: "q" }] });
      } catch (e) {
        return e as { kind: string; message: string };
      }
    };
    openaiThrow = await openaiError(403, { message: "Your team abc has either used all available credits or reached its monthly spending limit." });
    expect(await run()).toMatchObject({ kind: "insufficient_credit" });
    openaiThrow = await openaiError(403, { message: "Forbidden" });
    const r = await run();
    expect(r).toMatchObject({ kind: "invalid_auth" });
    expect(r!.message).toMatch(/^xAI/);
    openaiThrow = await openaiError(400, { message: "Incorrect API key provided: xa***Q1. You can obtain an API key from https://console.x.ai." });
    const bad = await run();
    expect(bad).toMatchObject({ kind: "invalid_auth" });
    expect(bad!.message).not.toMatch(/xa\*\*\*/);
  });

  it("sends an OpenAI-compatible endpoint to its own base URL", async () => {
    openaiResponse = { id: "c", model: "proxy-model", status: "completed", output_text: "ok", output: [], usage: null };
    const { OpenAIProvider } = await import("@/modules/ai/providers/openai");
    await new OpenAIProvider({ apiKey: "tok", flavor: "compatible", baseURL: "http://10.0.0.5:4000/v1" }).generate({ model: "proxy-model", effort: "low", maxOutputTokens: 10, system: [], messages: [{ role: "user", content: "q" }] });
    expect(openaiCalls[0].options).toMatchObject({ baseURL: "http://10.0.0.5:4000/v1", fetchOptions: { redirect: "error" } }); // a proxy may not bounce the prompt elsewhere
  });
});

describe("Gemini adapter (Interactions API)", () => {
  it("streams with store:false, thinking_level, response_format JSON schema, documents first; sums usage across continuation hops", async () => {
    geminiEvents = [
      { event_type: "interaction.created", interaction: { id: "i1", status: "in_progress" } },
      { event_type: "step.delta", index: 0, delta: { type: "thought_summary", text: "thinking" } },
      { event_type: "step.delta", index: 1, delta: { type: "text", text: '{"ok":' } },
      { event_type: "interaction.completed", interaction: { id: "i1", status: "requires_continuation", model: "gemini-4-carbon", usage: { total_input_tokens: 1000, total_cached_tokens: 200, total_output_tokens: 50, total_thought_tokens: 30 } } },
      { event_type: "step.delta", index: 0, delta: { type: "text", text: "true}" } },
      { event_type: "interaction.completed", interaction: { id: "i2", status: "completed", model: "gemini-4-carbon", usage: { total_input_tokens: 1100, total_cached_tokens: 1000, total_output_tokens: 10, total_thought_tokens: 0 } } },
    ];
    const { GeminiProvider } = await import("@/modules/ai/providers/gemini");
    const deltas: string[] = [];
    const ctrl = new AbortController();
    const res = await new GeminiProvider({ apiKey: "AIza-test" }).generate({
      model: "gemini-4-carbon",
      effort: "xhigh",
      maxOutputTokens: 64_000,
      system: [{ text: "rules" }, { text: "corpus" }],
      messages: [{ role: "user", content: [{ type: "text", text: "Read" }, { type: "pdf", base64: "JVBERi0=", filename: "a.pdf" }, { type: "image", base64: "AAAA", mediaType: "image/png" }] }],
      jsonSchema: SCHEMA,
      onText: (d) => deltas.push(d),
      signal: ctrl.signal,
    });
    const call = geminiCalls[0];
    expect(call.options).toMatchObject({ apiKey: "AIza-test", vertexai: false, httpOptions: { baseUrl: "https://generativelanguage.googleapis.com" } });
    expect(call.params).toMatchObject({
      model: "gemini-4-carbon",
      store: false,
      stream: true,
      system_instruction: "rules\n\ncorpus",
      generation_config: { max_output_tokens: 64_000, thinking_level: "high" }, // carbon has no xhigh
      response_format: { type: "text", mime_type: "application/json", schema: SCHEMA.schema },
    });
    expect(call.reqOpts).toMatchObject({ retries: { strategy: "none" }, fetch_options: { signal: ctrl.signal } });
    const input = call.params.input as { type: string; content: { type: string }[] }[];
    expect(input[0].type).toBe("user_input");
    expect(input[0].content.map((c) => c.type)).toEqual(["document", "image", "text"]);
    expect(res.text).toBe('{"ok":true}');
    expect(deltas.join("")).toBe('{"ok":true}');
    expect(res).toMatchObject({ provider: "gemini", model: "gemini-4-carbon", stopReason: "end", requestId: "i2" });
    // input 2100 total − 1200 cached = 900 uncached; output 60 + thought 30 = 90 (thought billed as output).
    expect(res.iterations[0].usage).toEqual({ inputTokens: 900, outputTokens: 90, cacheReadTokens: 1200, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, thinkingTokens: 30 });
  });

  it("maps incomplete to max_tokens and safety blocks to a refusal", async () => {
    const { GeminiProvider } = await import("@/modules/ai/providers/gemini");
    const p = new GeminiProvider({ apiKey: "AIza-test" });
    const req = { model: "gemini-4-neon", effort: "max" as const, maxOutputTokens: 10, system: [], messages: [{ role: "user" as const, content: "q" }] };
    geminiEvents = [{ event_type: "interaction.completed", interaction: { id: "i", status: "incomplete", usage: {} } }];
    expect((await p.generate(req)).stopReason).toBe("max_tokens");
    expect(geminiCalls[0].params.generation_config).toMatchObject({ thinking_level: "xhigh" }); // neon takes xhigh
    geminiEvents = [{ event_type: "error", error: { code: "prohibited_content", message: "blocked" } }];
    expect((await p.generate(req)).stopReason).toBe("refusal");
  });

  it("reads Google RPC error details: a per-day quota waits for the Pacific reset, a per-minute quota for RetryInfo, 'limit: 0' is no quota at all", async () => {
    const { GeminiProvider } = await import("@/modules/ai/providers/gemini");
    const p = new GeminiProvider({ apiKey: "AIza-test" });
    // The body Gemini actually sends for a 429 (google.rpc.Status with typed details).
    const quotaErr = (quotaId: string, message: string, retryDelay = "35s") =>
      Object.assign(new Error("429"), {
        name: "APIError",
        status: 429,
        headers: new Headers(),
        error: {
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message,
            details: [
              { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_requests", quotaId }] },
              { "@type": "type.googleapis.com/google.rpc.Help", links: [{ description: "Learn more", url: "https://ai.google.dev/gemini-api/docs/rate-limits" }] },
              { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay },
            ],
          },
        },
      });
    const run = async (err: unknown) => {
      geminiThrow = err;
      try {
        await p.generate({ model: "gemini-4-carbon", effort: "low", maxOutputTokens: 10, system: [], messages: [{ role: "user", content: "q" }] });
      } catch (e) {
        return e as { kind: string; retryable: boolean; retryAfterMs?: number };
      }
    };
    const daily = await run(quotaErr("GenerateRequestsPerDayPerProjectPerModel", "You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generate_content_requests, limit: 250"));
    expect(daily).toMatchObject({ kind: "rate_limited", retryable: true });
    expect(daily!.retryAfterMs).toBeGreaterThan(60_000); // until midnight Pacific, not the 35 s hint
    const perMinute = await run(quotaErr("GenerateRequestsPerMinutePerProjectPerModel", "You exceeded your current quota. limit: 10"));
    expect(perMinute).toMatchObject({ kind: "rate_limited", retryAfterMs: 35_000 });
    const none = await run(quotaErr("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-4-neon"));
    expect(none).toMatchObject({ kind: "insufficient_credit", retryable: false });
    expect(none!.retryAfterMs).toBeUndefined(); // the credit cool-down (an hour) applies
    const tooLong = Object.assign(new Error("400"), { name: "APIError", status: 400, headers: new Headers(), error: { error: { code: 400, status: "INVALID_ARGUMENT", message: "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576)." } } });
    expect(await run(tooLong)).toMatchObject({ kind: "unsupported_by_provider" });
  });

  it("classifies errors: 402 credit, 429 daily quota with a long cool-down, 503 overload, 401/403 auth, 404 model, network", async () => {
    const { GeminiProvider } = await import("@/modules/ai/providers/gemini");
    const p = new GeminiProvider({ apiKey: "AIza-test" });
    const apiErr = (status: number, code: string) => Object.assign(new Error(`${status}`), { name: "APIError", status, headers: new Headers(), error: { error: { code, message: "You exceeded your current quota, please check your plan and billing details." } } });
    const kindOf = async (err: unknown) => {
      geminiThrow = err;
      try {
        await p.generate({ model: "gemini-4-carbon", effort: "low", maxOutputTokens: 10, system: [], messages: [{ role: "user", content: "q" }] });
      } catch (e) {
        return e as { kind: string; retryable: boolean; retryAfterMs?: number };
      }
    };
    expect(await kindOf(apiErr(402, "payment_required"))).toMatchObject({ kind: "insufficient_credit", retryable: false });
    const daily = await kindOf(apiErr(429, "quota_exceeded"));
    expect(daily).toMatchObject({ kind: "rate_limited", retryable: true });
    expect(daily!.retryAfterMs).toBeGreaterThan(60_000); // until midnight Pacific
    expect(await kindOf(apiErr(429, "rate_limit_exceeded"))).toMatchObject({ kind: "rate_limited" });
    expect((await kindOf(apiErr(429, "rate_limit_exceeded")))!.retryAfterMs).toBeUndefined();
    expect(await kindOf(apiErr(503, "service_unavailable"))).toMatchObject({ kind: "overloaded", retryable: true });
    expect(await kindOf(apiErr(401, "authentication"))).toMatchObject({ kind: "invalid_auth" });
    expect(await kindOf(apiErr(403, "permission_denied"))).toMatchObject({ kind: "invalid_auth" });
    expect(await kindOf(apiErr(404, "model_not_found"))).toMatchObject({ kind: "model_unavailable" });
    expect(await kindOf(apiErr(504, "deadline_exceeded"))).toMatchObject({ kind: "connection" });
    expect(await kindOf(apiErr(499, "cancelled"))).toMatchObject({ kind: "cancelled", retryable: false });
    expect(await kindOf(Object.assign(new Error("fetch failed"), { name: "APIConnectionError" }))).toMatchObject({ kind: "connection", retryable: true });
    // Google reports a bad key as 400 INVALID_ARGUMENT / API_KEY_INVALID: still a rejected key, not a bad request.
    const badKey = Object.assign(new Error("400"), { name: "APIError", status: 400, headers: new Headers(), error: { error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key." } } });
    expect(await kindOf(badKey)).toMatchObject({ kind: "invalid_auth" });
  });
});

describe("error classification (shared)", () => {
  it("treats Anthropic's 429 enforced_spend_limit_reached and 400 low credit as out of credit, 529 as overload", async () => {
    const { classifyHttpError, httpErrorFields } = await import("@/modules/ai/providers/classify");
    const anthropicErr = (status: number, type: string, message: string, errorCode?: string) =>
      httpErrorFields({ status, headers: new Headers({ "retry-after": "12" }), message, error: { type: "error", error: { type, message, ...(errorCode ? { details: { error_code: errorCode } } : {}) } } });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(429, "rate_limit_error", "Rate limited"))).toMatchObject({ kind: "rate_limited", retryAfterMs: 12_000 });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(429, "rate_limit_error", "Spend limit", "enforced_spend_limit_reached"))).toMatchObject({ kind: "insufficient_credit", retryable: false });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."))).toMatchObject({ kind: "insufficient_credit" });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(402, "billing_error", "Billing"))).toMatchObject({ kind: "insufficient_credit" });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(529, "overloaded_error", "Overloaded"))).toMatchObject({ kind: "overloaded", retryable: true });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(401, "authentication_error", "invalid x-api-key"))).toMatchObject({ kind: "invalid_auth" });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(403, "permission_error", "nope"))).toMatchObject({ kind: "invalid_auth" });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(404, "not_found_error", "model: x"))).toMatchObject({ kind: "model_unavailable" });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(400, "invalid_request_error", "bad"))).toMatchObject({ kind: "bad_request", retryable: false });
    // Over this model's limits: another provider may still answer.
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(413, "request_too_large", "Request exceeds the maximum allowed number of bytes."))).toMatchObject({ kind: "unsupported_by_provider", retryable: false });
    expect(classifyHttpError("anthropic", "Anthropic", anthropicErr(400, "invalid_request_error", "prompt is too long: 1200000 tokens > 1000000 maximum"))).toMatchObject({ kind: "unsupported_by_provider" });
    expect(classifyHttpError("xai", "xAI", { status: 400, message: "This model's maximum prompt length is 256000 but the request contains 300000 tokens." })).toMatchObject({ kind: "unsupported_by_provider" });
  });

  it("reads Retry-After as seconds, an HTTP date or retry-after-ms, bounded to 24 h", async () => {
    const { retryAfterFrom } = await import("@/modules/ai/providers/types");
    const now = Date.parse("2026-11-25T12:00:00Z");
    expect(retryAfterFrom(new Headers({ "retry-after": "30" }), now)).toBe(30_000);
    expect(retryAfterFrom(new Headers({ "retry-after-ms": "1500" }), now)).toBe(1500);
    expect(retryAfterFrom(new Headers({ "retry-after": "Wed, 25 Nov 2026 12:01:00 GMT" }), now)).toBe(60_000);
    expect(retryAfterFrom(new Headers({ "retry-after": String(10 * 24 * 3600) }), now)).toBe(24 * 3600_000);
    expect(retryAfterFrom(new Headers(), now)).toBeUndefined();
  });

  it("builds each credential type's adapter with SDK retries off and the right endpoint", async () => {
    const { providerForCredential } = await import("@/modules/ai/providers");
    expect(providerForCredential({ type: "xai", baseUrl: null, authHeader: null }, "xai-k").id).toBe("xai");
    expect(providerForCredential({ type: "openai", baseUrl: null, authHeader: null }, "sk-k").id).toBe("openai");
    expect(providerForCredential({ type: "gemini", baseUrl: null, authHeader: null }, "AIza-k").id).toBe("gemini");
    // Compatible endpoints only when the operator enabled them (off by default).
    const { resetEnvCache } = await import("@/platform/env");
    expect(() => providerForCredential({ type: "openai_compatible", baseUrl: "https://proxy.example.com/v1", authHeader: null }, "t")).toThrow(/turned off/);
    process.env.AI_COMPATIBLE_ENDPOINTS = "1";
    resetEnvCache();
    try {
      expect(providerForCredential({ type: "openai_compatible", baseUrl: "https://proxy.example.com/v1", authHeader: null }, "t").id).toBe("openai");
      expect(() => providerForCredential({ type: "openai_compatible", baseUrl: null, authHeader: null }, "t")).toThrow();
    } finally {
      delete process.env.AI_COMPATIBLE_ENDPOINTS;
      resetEnvCache();
    }
  });
});
