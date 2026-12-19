import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The Anthropic adapter on the REAL @anthropic-ai/sdk with a mocked fetch: what actually goes on
 * the wire. The SDK sends an API key as `Authorization: Bearer` and merges ANTHROPIC_CUSTOM_HEADERS
 * from the environment into every request; a compatible endpoint that asks for x-api-key must get
 * exactly that header, and nothing from the worker's environment may reach any endpoint.
 */

type Seen = { url: string; headers: Record<string, string>; redirect: RequestRedirect | undefined };

function captureFetch(): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    seen.push({ url: String(input), headers, redirect: init?.redirect });
    return new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }), { status: 401, headers: { "content-type": "application/json" } });
  });
  return seen;
}

async function call(opts: ConstructorParameters<typeof import("@/modules/ai/providers/anthropic").AnthropicProvider>[0]) {
  const { AnthropicProvider } = await import("@/modules/ai/providers/anthropic");
  const err = await new AnthropicProvider(opts)
    .generate({ model: "claude-opus-5-5", effort: "low", maxOutputTokens: 16, system: [], messages: [{ role: "user", content: "hi" }] })
    .catch((e) => e as { kind?: string });
  return err;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_CUSTOM_HEADERS;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
});

describe("Anthropic adapter on the real SDK: outgoing headers", () => {
  it("sends a compatible endpoint's key as x-api-key (no Authorization), never env headers, and refuses redirects", async () => {
    const seen = captureFetch();
    process.env.ANTHROPIC_CUSTOM_HEADERS = "X-Leak: from-env";
    process.env.ANTHROPIC_AUTH_TOKEN = "env-token-should-not-be-used";
    const err = await call({ apiKey: "proxy-token-1234", keyHeader: "x-api-key", baseURL: "https://proxy.example.com", maxRetries: 0 });
    expect(err).toMatchObject({ kind: "invalid_auth" });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toMatch(/^https:\/\/proxy\.example\.com\/v1\/messages/);
    expect(seen[0].headers["x-api-key"]).toBe("proxy-token-1234");
    expect(seen[0].headers.authorization).toBeUndefined();
    expect(seen[0].headers["x-leak"]).toBeUndefined();
    expect(seen[0].redirect).toBe("error");
    // The environment is restored afterwards (only hidden while the client was built).
    expect(process.env.ANTHROPIC_CUSTOM_HEADERS).toBe("X-Leak: from-env");
  });

  it("sends a Bearer token when the endpoint asks for one, and the console key the SDK's way on the first-party API", async () => {
    const seen = captureFetch();
    process.env.ANTHROPIC_CUSTOM_HEADERS = "X-Leak: from-env";
    await call({ authToken: "bearer-token-5678", baseURL: "https://proxy.example.com", maxRetries: 0 });
    expect(seen[0].headers.authorization).toBe("Bearer bearer-token-5678");
    expect(seen[0].headers["x-api-key"]).toBeUndefined();
    expect(seen[0].headers["x-leak"]).toBeUndefined();

    await call({ apiKey: "sk-ant-api03-first-party", maxRetries: 0 });
    expect(seen[1].url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    expect(seen[1].headers.authorization).toBe("Bearer sk-ant-api03-first-party");
    expect(seen[1].headers["x-leak"]).toBeUndefined();
    expect(seen[1].redirect).toBeUndefined();
  });
});
