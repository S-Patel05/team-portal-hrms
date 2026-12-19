import { describe, expect, it, vi } from "vitest";
import { AiProviderError, type AiErrorKind } from "@/modules/ai/providers/types";
import { ChainExhaustedError, ChainOutputError, CredentialSkip, chainNote, cooldownMs, credentialModelFor, planChain, runChain, type ChainCredential, type ChainTask } from "@/modules/ai/chain";

/** Pure credential-chain rules: order, eligibility, model mapping, cool-downs and failover per error class. */

function cred(id: string, type: ChainCredential["type"], priority: number, extra: Partial<ChainCredential> = {}): ChainCredential {
  return { id, type, label: id, priority, enabled: true, needsAttention: false, coolingUntil: null, modelMap: {}, defaultModel: null, monthlyCapMicros: 0, secretId: `s-${id}`, baseUrl: null, authHeader: null, ...extra };
}

const TASK: ChainTask = { taskKey: "generation", provider: "anthropic", model: "claude-opus-5-5" };
const err = (kind: AiErrorKind, retryAfterMs?: number) => new AiProviderError(`failed: ${kind}`, ["rate_limited", "overloaded", "server_error", "connection"].includes(kind), undefined, kind, retryAfterMs);

describe("planChain", () => {
  it("orders by priority and skips paused, flagged and cooling credentials", () => {
    const now = new Date("2026-11-25T12:00:00Z");
    const { usable, skipped } = planChain(
      [
        cred("c", "xai", 3),
        cred("a", "anthropic", 0, { enabled: false }),
        cred("b", "openai", 1, { needsAttention: true }),
        cred("d", "gemini", 2, { coolingUntil: new Date(now.getTime() + 60_000) }),
        cred("e", "anthropic", 4, { coolingUntil: new Date(now.getTime() - 1) }),
      ],
      now,
    );
    expect(usable.map((c) => c.id)).toEqual(["c", "e"]);
    expect(skipped.map((s) => [s.cred.id, s.reason])).toEqual([
      ["a", "paused"],
      ["b", "needs_attention"],
      ["d", "cooling"],
    ]);
  });
});

describe("credentialModelFor (cross-provider model mapping)", () => {
  it("uses the per-task mapping, else the task model on the same provider, else the credential's default, else the provider default", () => {
    expect(credentialModelFor(cred("a", "anthropic", 0), TASK)).toBe("claude-opus-5-5");
    expect(credentialModelFor(cred("a", "anthropic", 0, { modelMap: { generation: "claude-sonnet-5-5" } }), TASK)).toBe("claude-sonnet-5-5");
    expect(credentialModelFor(cred("o", "openai", 0), TASK)).toBe("gpt-6.2-astra");
    expect(credentialModelFor(cred("o", "openai", 0, { defaultModel: "gpt-6.2-sol" }), TASK)).toBe("gpt-6.2-sol");
    expect(credentialModelFor(cred("g", "gemini", 0, { modelMap: { generation: "gemini-4-neon" } }), TASK)).toBe("gemini-4-neon");
    expect(credentialModelFor(cred("x", "xai", 0), TASK)).toBe("grok-4.7");
    // The reader follows the analysis mapping.
    expect(credentialModelFor(cred("g", "gemini", 0, { modelMap: { analysis: "gemini-4-hydrogen" } }), { ...TASK, taskKey: "reader" })).toBe("gemini-4-hydrogen");
    // A compatible Anthropic endpoint runs the task's Claude model unless mapped.
    expect(credentialModelFor(cred("p", "anthropic_compatible", 0), TASK)).toBe("claude-opus-5-5");
  });

  it("names the provider/model that answered when it differs from the task's", () => {
    expect(chainNote(TASK, cred("a", "anthropic", 0), "claude-opus-5-5")).toBeNull();
    expect(chainNote(TASK, { ...cred("x", "xai", 0), label: "Grok backup" }, "grok-4.7")).toBe("Answered by xAI Grok grok-4.7 (credential “Grok backup”) instead of Anthropic claude-opus-5-5.");
  });
});

describe("cooldownMs", () => {
  it("honours Retry-After (at least 5 s), uses class defaults, and never cools for a model or request problem", () => {
    expect(cooldownMs("rate_limited", 42_000)).toBe(42_000);
    expect(cooldownMs("rate_limited", 100)).toBe(5_000);
    expect(cooldownMs("rate_limited")).toBe(60_000);
    expect(cooldownMs("overloaded")).toBe(30_000);
    expect(cooldownMs("server_error")).toBe(30_000);
    expect(cooldownMs("connection")).toBe(15_000);
    expect(cooldownMs("insufficient_credit")).toBe(3_600_000);
    expect(cooldownMs("model_unavailable")).toBeNull();
    expect(cooldownMs("unsupported_by_provider")).toBeNull();
    expect(cooldownMs("invalid_auth")).toBeNull();
    expect(cooldownMs("bad_request")).toBeNull();
  });
});

describe("runChain", () => {
  const creds = [cred("anth", "anthropic", 0), cred("oai", "openai", 1), cred("gem", "gemini", 2), cred("grok", "xai", 3)];

  it.each(["rate_limited", "overloaded", "server_error", "connection", "insufficient_credit", "invalid_auth", "model_unavailable", "unsupported_by_provider"] as AiErrorKind[])("fails over on %s to the next credential, cross-provider", async (kind) => {
    const calls: string[] = [];
    const onFailure = vi.fn(async () => undefined);
    const out = await runChain(creds, TASK, {
      attempt: async (c, model) => {
        calls.push(`${c.id}:${model}`);
        if (c.id === "anth") throw err(kind);
        return { text: "ok" };
      },
      onFailure,
    });
    expect(calls).toEqual(["anth:claude-opus-5-5", "oai:gpt-6.2-astra"]);
    expect(out.credential.id).toBe("oai");
    expect(out.note).toMatch(/Answered by OpenAI gpt-6\.2-astra/);
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ id: "anth" }), "claude-opus-5-5", expect.objectContaining({ kind }));
    expect(out.attempts.map((a) => a.outcome)).toEqual([kind, "ok"]);
  });

  it.each(["bad_request", "refused", "cancelled", "other"] as AiErrorKind[])("stops at once on %s (another credential would fail the same way)", async (kind) => {
    const attempt = vi.fn(async () => {
      throw err(kind);
    });
    await expect(runChain(creds, TASK, { attempt })).rejects.toMatchObject({ kind });
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it("stops on any non-provider error (budget stop, egress) without trying another key", async () => {
    const attempt = vi.fn(async () => {
      throw new Error("budget");
    });
    await expect(runChain(creds, TASK, { attempt })).rejects.toThrow("budget");
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it("skips a credential whose cap is reached and records why", async () => {
    const out = await runChain(creds, TASK, {
      attempt: async (c) => {
        if (c.id === "anth") throw new CredentialSkip("cap", "Its monthly cap of $5.00 would be crossed.");
        return "ok";
      },
    });
    expect(out.credential.id).toBe("oai");
    expect(out.attempts[0]).toMatchObject({ credentialId: "anth", outcome: "skipped:cap" });
  });

  it("retries a mismatching structured answer once on the same credential, then fails over", async () => {
    const calls: string[] = [];
    const out = await runChain(creds, TASK, {
      attempt: async (c) => {
        calls.push(c.label);
        return c.id === "gem" ? "good" : "bad";
      },
      validate: (r) => (r === "good" ? "ok" : "retry"),
    });
    expect(calls).toEqual(["anth", "anth", "oai", "oai", "gem"]);
    expect(out.result).toBe("good");
    expect(out.attempts.map((a) => a.outcome)).toEqual(["invalid_output", "invalid_output", "invalid_output", "invalid_output", "ok"]);
  });

  it("returns a refusal as final ('stop') instead of shopping it to another provider", async () => {
    const attempt = vi.fn(async () => "refused");
    const out = await runChain(creds, TASK, { attempt, validate: () => "stop" });
    expect(out.credential.id).toBe("anth");
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it("throws a schema error when every credential keeps answering with the wrong shape", async () => {
    await expect(runChain([creds[0]], TASK, { attempt: async () => "bad", validate: () => "retry" })).rejects.toBeInstanceOf(ChainOutputError);
  });

  it("when every key is busy, throws a RETRYABLE error with the soonest cool-down; when all are broken, a final one", async () => {
    const now = new Date("2026-11-25T12:00:00Z");
    const busy = runChain([cred("a", "anthropic", 0), cred("b", "openai", 1, { coolingUntil: new Date(now.getTime() + 20_000) })], TASK, { attempt: async () => Promise.reject(err("rate_limited", 45_000)) }, now);
    await expect(busy).rejects.toMatchObject({ retryable: true, kind: "rate_limited", retryAfterMs: 20_000 });
    const broken = runChain([cred("a", "anthropic", 0), cred("b", "openai", 1)], TASK, { attempt: async () => Promise.reject(err("invalid_auth")) }, now);
    await expect(broken).rejects.toBeInstanceOf(ChainExhaustedError);
    await expect(broken).rejects.toMatchObject({ retryable: false, kind: "invalid_auth" });
  });

  it("refuses to run with nothing enabled", async () => {
    await expect(runChain([], TASK, { attempt: async () => "x" })).rejects.toThrow(/No AI credential is enabled/);
  });
});
