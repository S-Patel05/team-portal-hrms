import { describe, expect, it, vi } from "vitest";

/**
 * Contract test for the Anthropic adapter (contract §1): we capture the exact request the
 * SDK receives and feed back a recorded-shape final message, so the real path is verified
 * without network or a key.
 */
const captured: { body: Record<string, unknown>; opts: Record<string, unknown> }[] = [];
let finalMessage: Record<string, unknown> = {};

vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status?: number;
  }
  class Anthropic {
    static APIError = APIError;
    static APIUserAbortError = class extends APIError {};
    static AuthenticationError = class extends APIError {};
    static PermissionDeniedError = class extends APIError {};
    static NotFoundError = class extends APIError {};
    static RateLimitError = class extends APIError {};
    static BadRequestError = class extends APIError {};
    static InternalServerError = class extends APIError {};
    static APIConnectionError = class extends APIError {};
    beta = {
      messages: {
        stream: (body: Record<string, unknown>, opts: Record<string, unknown>) => {
          captured.push({ body, opts });
          const handlers: ((d: string) => void)[] = [];
          return {
            request_id: "req_123",
            on: (ev: string, fn: (d: string) => void) => {
              if (ev === "text") handlers.push(fn);
            },
            finalMessage: async () => {
              handlers.forEach((h) => h("Hello"));
              return finalMessage;
            },
          };
        },
      },
    };
    constructor(public readonly options: Record<string, unknown>) {}
  }
  return { default: Anthropic };
});

describe("AnthropicProvider request shape", () => {
  it("uses adaptive thinking, explicit effort, streaming finalMessage, structured output, PDF blocks first, caching and the refusal fallback", async () => {
    finalMessage = {
      model: "claude-opus-5-5",
      stop_reason: "end_turn",
      stop_details: null,
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text: '{"ok":true}' },
      ],
      usage: {
        input_tokens: 1200,
        output_tokens: 800,
        cache_read_input_tokens: 5000,
        cache_creation_input_tokens: 300,
        cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 },
        output_tokens_details: { thinking_tokens: 350 },
        iterations: null,
      },
    };
    const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
    const p = new AnthropicProvider("sk-ant-test-key-not-real-000000000000");
    const deltas: string[] = [];
    const res = await p.generate({
      model: "claude-opus-5-5",
      effort: "high",
      maxOutputTokens: 32_000,
      system: [{ text: "stable rules", cache: "1h" }, { text: "project corpus", cache: "5m" }],
      messages: [{ role: "user", content: [{ type: "text", text: "Read this" }, { type: "pdf", base64: "JVBERi0=", filename: "brief.pdf" }] }],
      jsonSchema: { name: "x", schema: { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" } }, required: ["ok"] } },
      onText: (d) => deltas.push(d),
    });

    const body = captured[0].body;
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.output_config).toEqual({ effort: "high", format: { type: "json_schema", schema: expect.any(Object) } });
    expect(body.max_tokens).toBe(32_000);
    for (const banned of ["temperature", "top_p", "top_k", "tool_choice", "budget_tokens"]) expect(body).not.toHaveProperty(banned);
    expect(body.fallbacks).toBe("default");
    expect(body.betas).toEqual(["server-side-fallback-2026-07-01"]);
    const system = body.system as { text: string; cache_control?: { ttl: string } }[];
    expect(system[0].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
    expect(system[1].cache_control).toEqual({ type: "ephemeral", ttl: "5m" });
    const content = (body.messages as { content: { type: string }[] }[])[0].content;
    expect(content.map((c) => c.type)).toEqual(["document", "text"]); // document before text
    const msgs = body.messages as { role: string }[];
    expect(msgs[msgs.length - 1].role).toBe("user"); // no assistant prefill

    expect(deltas.join("")).toBe("Hello");
    expect(res.text).toBe('{"ok":true}');
    expect(res.stopReason).toBe("end");
    expect(res.requestId).toBe("req_123");
    expect(res.iterations[0].usage).toEqual({ inputTokens: 1200, outputTokens: 800, cacheReadTokens: 5000, cacheWrite5mTokens: 100, cacheWrite1hTokens: 200, thinkingTokens: 350 });
  });

  it("reports refusals with category and bills each fallback iteration at its own model", async () => {
    finalMessage = {
      model: "claude-opus-4-8",
      stop_reason: "end_turn",
      stop_details: null,
      content: [{ type: "text", text: "answer" }],
      usage: {
        input_tokens: 10,
        output_tokens: 20,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_creation: null,
        output_tokens_details: { thinking_tokens: 5 },
        iterations: [
          { type: "message", model: "claude-opus-5-5", input_tokens: 100, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
          { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
        ],
      },
    };
    const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
    const res = await new AnthropicProvider("sk-ant-x").generate({ model: "claude-opus-5-5", effort: "low", maxOutputTokens: 1000, system: [], messages: [{ role: "user", content: "q" }] });
    expect(res.iterations.map((i) => [i.model, i.fallback])).toEqual([
      ["claude-opus-5-5", false],
      ["claude-opus-4-8", true],
    ]);
    expect(res.iterations[1].usage.thinkingTokens).toBe(5);

    finalMessage = { ...finalMessage, stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: "declined" }, usage: { ...(finalMessage.usage as object), iterations: null } };
    const refused = await new AnthropicProvider("sk-ant-x").generate({ model: "claude-opus-5-5", effort: "low", maxOutputTokens: 1000, system: [], messages: [{ role: "user", content: "q" }] });
    expect(refused.stopReason).toBe("refusal");
    expect(refused.refusal).toEqual({ category: "cyber", explanation: "declined" });
  });

  it("does not send the fallback beta to models that do not support it", async () => {
    captured.length = 0;
    const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
    await new AnthropicProvider("sk-ant-x").generate({ model: "claude-haiku-5-5", effort: "low", maxOutputTokens: 1000, system: [], messages: [{ role: "user", content: "q" }] });
    expect(captured[0].body).not.toHaveProperty("fallbacks");
    expect(captured[0].body).not.toHaveProperty("betas");
  });

  it("only sends thinking and effort a model accepts (no 400 on an older model chosen in AI settings)", async () => {
    const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
    const call = async (model: string, effort: "low" | "xhigh" = "xhigh") => {
      captured.length = 0;
      await new AnthropicProvider("sk-ant-x").generate({ model, effort, maxOutputTokens: 1000, system: [], messages: [{ role: "user", content: "q" }] });
      return captured[0].body;
    };
    expect(await call("claude-opus-5-5")).toMatchObject({ thinking: { type: "adaptive" }, output_config: { effort: "xhigh" } });
    expect(await call("claude-opus-4-6")).toMatchObject({ thinking: { type: "adaptive" }, output_config: { effort: "high" } }); // xhigh arrived with 4.7
    const haiku45 = await call("claude-haiku-4-5");
    expect(haiku45).not.toHaveProperty("thinking");
    expect(haiku45).not.toHaveProperty("output_config");
    const opus45 = await call("claude-opus-4-5-20251101");
    expect(opus45).not.toHaveProperty("thinking");
    expect(opus45).toMatchObject({ output_config: { effort: "high" } });
    for (const body of [haiku45, opus45]) for (const banned of ["temperature", "top_p", "budget_tokens"]) expect(body).not.toHaveProperty(banned);
  });

  it("refuses an assistant-final request (prefill is a 400 on current models)", async () => {
    const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
    await expect(
      new AnthropicProvider("sk-ant-x").generate({ model: "claude-opus-5-5", effort: "low", maxOutputTokens: 10, system: [], messages: [{ role: "user", content: "q" }, { role: "assistant", content: "{" }] }),
    ).rejects.toThrow(/prefill/);
  });

  it("joins the partial and the fallback model's continuation after a mid-stream fallback, and marks the iteration", async () => {
    finalMessage = {
      model: "claude-opus-4-8",
      stop_reason: "end_turn",
      stop_details: null,
      content: [
        { type: "text", text: '{"ok":' },
        { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-4-8" }, trigger: { type: "refusal" } },
        { type: "text", text: "true}" },
      ],
      usage: { input_tokens: 5, output_tokens: 6, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null, output_tokens_details: null, iterations: null },
    };
    const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
    const res = await new AnthropicProvider("sk-ant-x").generate({ model: "claude-opus-5-5", effort: "low", maxOutputTokens: 100, system: [], messages: [{ role: "user", content: "q" }] });
    expect(JSON.parse(res.text)).toEqual({ ok: true });
    expect(res.model).toBe("claude-opus-4-8");
    expect(res.iterations).toEqual([{ model: "claude-opus-4-8", usage: expect.objectContaining({ outputTokens: 6, thinkingTokens: 0 }), fallback: true }]);
  });
});

describe("AnthropicProvider in the credential chain", () => {
  it("pins the base URL and key explicitly (no env fallback), honours maxRetries, and skips the fallback beta on a compatible endpoint", async () => {
    finalMessage = { model: "claude-opus-5-5", stop_reason: "end_turn", stop_details: null, content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null, output_tokens_details: null, iterations: null } };
    const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
    const first = new AnthropicProvider({ apiKey: "sk-ant-x", maxRetries: 0 });
    expect((first as unknown as { client: { options: Record<string, unknown> } }).client.options).toMatchObject({ apiKey: "sk-ant-x", baseURL: "https://api.anthropic.com", maxRetries: 0 });
    const proxy = new AnthropicProvider({ authToken: "tok", baseURL: "http://localhost:4000", maxRetries: 0 });
    expect((proxy as unknown as { client: { options: Record<string, unknown> } }).client.options).toMatchObject({ authToken: "tok", apiKey: null, baseURL: "http://localhost:4000" });
    captured.length = 0;
    await proxy.generate({ model: "claude-opus-5-5", effort: "low", maxOutputTokens: 10, system: [], messages: [{ role: "user", content: "q" }] });
    expect(captured[0].body).not.toHaveProperty("betas");
    expect(captured[0].body).not.toHaveProperty("fallbacks");
  });

  it("maps SDK errors to chain classes without echoing the provider's text", async () => {
    const Anthropic = (await import("@anthropic-ai/sdk")).default as unknown as Record<string, new () => Error & Record<string, unknown>>;
    const { mapAnthropicError } = await import("@/modules/ai/providers/anthropic");
    const e = Object.assign(new Anthropic.RateLimitError(), { status: 429, headers: new Headers({ "retry-after": "3" }), error: { type: "error", error: { type: "rate_limit_error", message: "key sk-ant-secret over limit" } } });
    const mapped = mapAnthropicError(e) as Error & { kind: string; retryAfterMs: number };
    expect(mapped).toMatchObject({ kind: "rate_limited", retryAfterMs: 3000 });
    expect(mapped.message).not.toMatch(/sk-ant/);
    expect(mapAnthropicError(Object.assign(new Anthropic.APIConnectionError(), {}))).toMatchObject({ kind: "connection", retryable: true });
    expect(mapAnthropicError(Object.assign(new Anthropic.APIUserAbortError(), {}))).toMatchObject({ kind: "cancelled", retryable: false });
    expect(mapAnthropicError(Object.assign(new Anthropic.APIError(), { status: 529, error: { error: { type: "overloaded_error" } } }), "compatible").message).toMatch(/Anthropic-compatible endpoint/);
  });
});

describe("model capabilities", () => {
  it("knows which models take adaptive thinking, which effort levels and the server-side fallback", async () => {
    const { effortFor, modelCapabilities } = await import("@/modules/ai/models");
    expect(modelCapabilities("claude-opus-5-5")).toMatchObject({ adaptiveThinking: true, serverFallback: true });
    expect(modelCapabilities("claude-sonnet-5-5").serverFallback).toBe(true);
    expect(modelCapabilities("claude-haiku-5-5")).toMatchObject({ adaptiveThinking: true, serverFallback: false });
    expect(modelCapabilities("claude-fable-5-2")).toMatchObject({ adaptiveThinking: true, serverFallback: true });
    expect(modelCapabilities("anthropic.claude-opus-4-8").adaptiveThinking).toBe(true);
    expect(modelCapabilities("claude-sonnet-4-5").efforts).toEqual([]);
    expect(effortFor("claude-sonnet-4-6", "xhigh")).toBe("high");
    expect(effortFor("claude-opus-4-5", "max")).toBe("high");
    expect(effortFor("claude-haiku-4-5", "high")).toBeNull();
    expect(effortFor("claude-opus-5-5", "medium")).toBe("medium");
  });
});
