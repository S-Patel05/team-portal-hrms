import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import { LEGAL_NAME_CANARY_FULL, makeCanaryEmployee } from "../helpers/legal-name-canary";
import type { Actor } from "@/platform/authz/actor";
import type { AiProvider, GenerateRequest, GenerateResult } from "@/modules/ai/providers/types";

/**
 * The credential chain end to end on a throwaway database (AIP-01, AIP-03, AIP-04, AIP-06): this
 * process plays the worker (it can decrypt), and the provider adapters are replaced by scripted
 * fakes keyed on the credential's label, so every failure class is exercised without network.
 */

let t: TestDb;
let owner: Actor;
let admin: Actor;
let manager: Actor;
let ownerEmployeeId: string;

type Script = (req: GenerateRequest, cred: { label: string; key: string }) => Promise<GenerateResult> | GenerateResult;
const scripts = new Map<string, Script>();
const seenKeys: string[] = [];
const calls: { label: string; model: string }[] = [];

function ok(text: string, model: string, provider: GenerateResult["provider"]): GenerateResult {
  return { provider, model, text, stopReason: "end", iterations: [{ model, usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, thinkingTokens: 20 } }], requestId: "r", raw: [] };
}

async function providerError(kind: "rate_limited" | "invalid_auth" | "insufficient_credit" | "overloaded" | "bad_request", retryAfterMs?: number) {
  const { AiProviderError } = await import("@/modules/ai/providers/types");
  return new AiProviderError(`scripted ${kind}`, ["rate_limited", "overloaded"].includes(kind), kind === "invalid_auth" ? 401 : 429, kind, retryAfterMs);
}

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string; kind?: string };
    return `${err.code ?? ""} ${err.kind ?? ""} ${err.name} ${err.message}`;
  }
}

async function drain(max = 50) {
  const { db } = await import("@/platform/db/client");
  const { outbox } = await import("@/platform/outbox/schema");
  const { testChain, testCredential } = await import("@/modules/ai/chain-tests");
  for (let i = 0; i < max; i++) {
    const [row] = await db.select().from(outbox).where(and(isNull(outbox.dispatchedAt), eq(outbox.kind, "job"))).orderBy(asc(outbox.createdAt)).limit(1);
    if (!row) return;
    await db.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id));
    const p = row.payload as Record<string, string>;
    if (row.name === "ai.credential.test") await testCredential(p.credentialId);
    else if (row.name === "ai.chain.test") await testChain(p.checkId);
  }
}

const KEYS = {
  anthropic: "sk-ant-api03-CHAINCANARY-" + "a".repeat(30) + "AAAA",
  openai: "sk-proj-CHAINCANARY-" + "b".repeat(30) + "BBBB",
  gemini: "AIzaSyCHAINCANARY" + "c".repeat(22),
  xai: "xai-CHAINCANARY-" + "d".repeat(30) + "DDDD",
};

async function chainRows() {
  const { db } = await import("@/platform/db/client");
  const { aiCredentials } = await import("@/modules/ai/schema");
  return db.select().from(aiCredentials).where(isNull(aiCredentials.removedAt)).orderBy(asc(aiCredentials.priority));
}

function setCompatible(on: boolean) {
  if (on) process.env.AI_COMPATIBLE_ENDPOINTS = "1";
  else delete process.env.AI_COMPATIBLE_ENDPOINTS;
  return import("@/platform/env").then(({ resetEnvCache }) => resetEnvCache());
}

async function resetHealth() {
  const { db } = await import("@/platform/db/client");
  const { aiCredentials } = await import("@/modules/ai/schema");
  await db.update(aiCredentials).set({ needsAttention: false, coolingUntil: null, attentionReason: null, monthlyCapMicros: 0, enabled: true });
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker"; // this test process plays the worker (can decrypt)
  const { resetKeyProviderCache } = await import("@/platform/crypto/keys");
  resetKeyProviderCache();
  await import("@/modules/ai/jobs");
  const { seed: aiSeed } = await import("@/modules/ai/seed");
  const { db } = await import("@/platform/db/client");
  await aiSeed!.run({ db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined });
  const o = await makeEmployee({ role: "super_admin", name: "Morgan Chain" });
  ownerEmployeeId = o.id;
  owner = await actorFor(o.id);
  admin = await actorFor((await makeEmployee({ role: "admin", name: "Nora Chain" })).id);
  manager = await actorFor((await makeEmployee({ role: "manager", name: "Tobias Chain" })).id);
  const { setProviderFactoryForTests } = await import("@/modules/ai/client");
  setProviderFactoryForTests((cred, key) => {
    const provider: AiProvider = {
      id: cred.type === "gemini" ? "gemini" : cred.type === "xai" ? "xai" : cred.type.startsWith("openai") ? "openai" : "anthropic",
      generate: async (req) => {
        seenKeys.push(key);
        calls.push({ label: cred.label, model: req.model });
        const s = scripts.get(cred.label);
        if (!s) throw new Error(`no script for ${cred.label}`);
        return s(req, { label: cred.label, key });
      },
    };
    return provider;
  });
});

afterAll(async () => {
  const { setProviderFactoryForTests } = await import("@/modules/ai/client");
  setProviderFactoryForTests(null);
  delete process.env.KW_PROCESS;
  await setCompatible(false);
  await t?.drop();
});

beforeEach(() => {
  calls.length = 0;
});

describe("credential chain: authz and the write-only vault", () => {
  it("only ai.manage can list or change the chain; admins and managers are refused", async () => {
    const svc = await import("@/modules/ai/credentials");
    for (const a of [admin, manager]) {
      expect(await failure(svc.listCredentials(a))).toMatch(/FORBIDDEN/);
      expect(await failure(svc.createCredential(a, { type: "anthropic", label: "x", apiKey: KEYS.anthropic }))).toMatch(/FORBIDDEN/);
      expect(await failure(svc.requestChainTest(a))).toMatch(/FORBIDDEN/);
    }
    expect(await svc.listCredentials(owner)).toEqual([]);
  });

  it("an empty chain refuses live calls (the fake provider only serves dev/fake mode)", async () => {
    const { callAi } = await import("@/modules/ai/client");
    expect(await failure(callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "hi" }] }))).toMatch(/No AI credential is set up/);
  });

  it("stores keys write-only (masked last 4), refuses subscription tokens and wrong-provider keys, validates endpoints", async () => {
    const svc = await import("@/modules/ai/credentials");
    expect(await failure(svc.createCredential(owner, { type: "anthropic", label: "Sub", apiKey: "sk-ant-oat01-" + "z".repeat(40) }))).toMatch(/subscription sign-in token/);
    expect(await failure(svc.createCredential(owner, { type: "gemini", label: "Bad", apiKey: KEYS.openai }))).toMatch(/Google Gemini API key/);
    expect(await failure(svc.createCredential(owner, { type: "xai", label: "Bad", apiKey: KEYS.anthropic }))).toMatch(/xAI Grok API key/);
    expect(await failure(svc.createCredential(owner, { type: "anthropic", label: "Wrong model", apiKey: KEYS.anthropic, modelMap: { generation: "gpt-6.2-sol" } }))).toMatch(/is a OpenAI model/);
    // Compatible endpoints are off unless the operator turns them on (AI_COMPATIBLE_ENDPOINTS).
    expect(await failure(svc.createCredential(owner, { type: "openai_compatible", label: "Proxy", apiKey: "tok-123456789", baseUrl: "https://proxy.example.com/v1", defaultModel: "m" }))).toMatch(/turned off on this server/);
    await setCompatible(true);
    expect(await failure(svc.createCredential(owner, { type: "openai_compatible", label: "Proxy", apiKey: "tok-123456789", baseUrl: "http://proxy.example.com/v1", defaultModel: "m" }))).toMatch(/Use https/);
    expect(await failure(svc.createCredential(owner, { type: "openai_compatible", label: "Proxy", apiKey: "tok-123456789", baseUrl: "https://user:pw@proxy.example.com/v1", defaultModel: "m" }))).toMatch(/token field/);

    scripts.set("Anthropic main", (req) => ok("OK", req.model, "anthropic"));
    scripts.set("OpenAI backup", (req) => ok("OK", req.model, "openai"));
    scripts.set("Gemini", (req) => ok("OK", req.model, "gemini"));
    scripts.set("Grok", (req) => ok("OK", req.model, "xai"));
    await svc.createCredential(owner, { type: "anthropic", label: "Anthropic main", apiKey: KEYS.anthropic });
    await svc.createCredential(owner, { type: "openai", label: "OpenAI backup", apiKey: KEYS.openai, monthlyCapUsd: 50 });
    await svc.createCredential(owner, { type: "gemini", label: "Gemini", apiKey: KEYS.gemini, modelMap: { generation: "gemini-4-neon" } });
    await svc.createCredential(owner, { type: "xai", label: "Grok", apiKey: KEYS.xai });
    expect(await failure(svc.createCredential(owner, { type: "openai_compatible", label: "Meta", apiKey: "tok-123456789", baseUrl: "https://169.254.169.254/v1", defaultModel: "m" }))).toMatch(/reserved/);
    expect(await failure(svc.createCredential(owner, { type: "openai_compatible", label: "Meta", apiKey: "tok-123456789", baseUrl: "http://metadata.google.internal/v1", defaultModel: "m" }))).toMatch(/reserved/);
    // An internal proxy may use plain http (allowed only for this admin-configured type).
    scripts.set("Proxy", (req) => ok("OK", req.model, "openai"));
    const proxy = await svc.createCredential(owner, { type: "openai_compatible", label: "Proxy", apiKey: "tok-123456789", baseUrl: "http://localhost:4000/v1/", defaultModel: "corp-model" });
    await drain(); // new keys are tested at once in the worker

    const list = await svc.listCredentials(owner);
    expect(list.map((c) => [c.label, c.priority, c.last4, c.state])).toEqual([
      ["Anthropic main", 0, "AAAA", "working"],
      ["OpenAI backup", 1, "BBBB", "working"],
      ["Gemini", 2, "cccc", "working"],
      ["Grok", 3, "DDDD", "working"],
      ["Proxy", 4, "6789", "working"],
    ]);
    expect(list.find((c) => c.id === proxy.id)!.baseUrl).toBe("http://localhost:4000/v1");

    // A new URL is a new destination for the token: it must be pasted again (and is rotated).
    const proxyUpdate = { label: "Proxy", baseUrl: "https://llm-proxy.example.com/v1", modelMap: {}, defaultModel: "corp-model", monthlyCapUsd: 0 };
    expect(await failure(svc.updateCredential(owner, proxy.id, proxyUpdate))).toMatch(/token again/);
    await svc.updateCredential(owner, proxy.id, { ...proxyUpdate, apiKey: "tok-NEWURL-9876" });
    const moved = (await svc.listCredentials(owner)).find((c) => c.id === proxy.id)!;
    expect(moved).toMatchObject({ baseUrl: "https://llm-proxy.example.com/v1", last4: "9876", keyVersion: 2, state: "testing" });
    await drain();
    // Same URL, other fields: no token needed.
    await svc.updateCredential(owner, proxy.id, { ...proxyUpdate, label: "Proxy" });
    // The key test ran with the credential's analysis model and the real (decrypted) key.
    expect(seenKeys).toEqual(expect.arrayContaining(Object.values(KEYS)));

    const { db } = await import("@/platform/db/client");
    const { aiCredentials } = await import("@/modules/ai/schema");
    const { vaultSecretVersions, vaultSecrets } = await import("@/modules/vault/schema");
    const { auditLog } = await import("@/platform/audit/schema");
    const dump = JSON.stringify([await db.select().from(aiCredentials), await db.select().from(vaultSecrets), await db.select().from(vaultSecretVersions), await db.select().from(auditLog), list]);
    expect(dump).not.toContain("CHAINCANARY");
    const actions = (await db.select({ action: auditLog.action }).from(auditLog)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["ai.credential.create", "vault.secret.create", "vault.secret.use"]));

    // The web process cannot open a chain key.
    const { resetKeyProviderCache } = await import("@/platform/crypto/keys");
    const broker = await import("@/modules/vault/broker");
    delete process.env.KW_PROCESS;
    resetKeyProviderCache();
    expect(await failure(broker.withSecret((await chainRows())[0].secretId, { purpose: "test", kind: "ai_provider" }, async () => "x"))).toMatch(/background worker/);
    process.env.KW_PROCESS = "worker";
    resetKeyProviderCache();

    // Remove the proxy again: its secret is revoked, the row stays for attribution.
    await svc.removeCredential(owner, proxy.id);
    expect((await svc.listCredentials(owner)).map((c) => c.label)).not.toContain("Proxy");
    const [removed] = await db.select().from(aiCredentials).where(eq(aiCredentials.id, proxy.id));
    const [sec] = await db.select().from(vaultSecrets).where(eq(vaultSecrets.id, removed.secretId));
    expect(sec.status).toBe("revoked");
  });

  it("reorders (full permutation only), pauses and resumes", async () => {
    const svc = await import("@/modules/ai/credentials");
    const rows = await chainRows();
    const ids = rows.map((r) => r.id);
    expect(await failure(svc.reorderCredentials(owner, ids.slice(1)))).toMatch(/Reload and try again/);
    await svc.reorderCredentials(owner, [ids[3], ids[0], ids[1], ids[2]]);
    expect((await chainRows()).map((r) => r.label)).toEqual(["Grok", "Anthropic main", "OpenAI backup", "Gemini"]);
    await svc.reorderCredentials(owner, ids);
    await svc.setCredentialEnabled(owner, ids[0], false);
    expect((await svc.listCredentials(owner))[0].state).toBe("paused");
    await svc.setCredentialEnabled(owner, ids[0], true);
  });
});

describe("credential chain: every AI call walks it in order", () => {
  it("fails over on a rate limit with a Retry-After cool-down, attributes usage per credential and leaves a run warning", async () => {
    await resetHealth();
    scripts.set("Anthropic main", async () => {
      throw await providerError("rate_limited", 30_000);
    });
    scripts.set("OpenAI backup", (req) => ok("answer from openai", req.model, "openai"));
    const { callAi } = await import("@/modules/ai/client");
    const before = Date.now();
    const r = await callAi({ taskKey: "generation", employeeId: ownerEmployeeId }, { system: [{ text: "rules" }], messages: [{ role: "user", content: "write" }] });
    expect(r.text).toBe("answer from openai");
    expect(calls).toEqual([
      { label: "Anthropic main", model: "claude-opus-5-5" },
      { label: "OpenAI backup", model: "gpt-6.2-astra" },
    ]);
    expect(r.chainNote).toMatch(/Answered by OpenAI gpt-6\.2-astra \(credential “OpenAI backup”\) instead of Anthropic claude-opus-5-5/);

    const rows = await chainRows();
    const anth = rows.find((x) => x.label === "Anthropic main")!;
    expect(anth.coolingUntil!.getTime()).toBeGreaterThanOrEqual(before + 29_000);
    expect(anth.lastErrorKind).toBe("rate_limited");

    const { db } = await import("@/platform/db/client");
    const { aiUsageEvents } = await import("@/modules/ai/schema");
    const usage = await db.select().from(aiUsageEvents).where(eq(aiUsageEvents.taskKey, "generation")).orderBy(asc(aiUsageEvents.createdAt));
    expect(usage.map((u) => [u.provider, u.model, u.outcome, u.credentialId])).toEqual([
      ["anthropic", "claude-opus-5-5", "error", anth.id],
      ["openai", "gpt-6.2-astra", "ok", rows.find((x) => x.label === "OpenAI backup")!.id],
    ]);
    expect(usage[1].chainNote).toMatch(/OpenAI backup/);
    // Priced from the extended table: 1000 in × $8 + 100 out × $40 per 1M = $0.012.
    expect(usage[1].costMicros).toBe(12_000);
    expect(r.costMicros).toBe(12_000);

    // While it cools down, the next call goes straight to the backup.
    calls.length = 0;
    await callAi({ taskKey: "generation" }, { system: [], messages: [{ role: "user", content: "again" }] });
    expect(calls.map((c) => c.label)).toEqual(["OpenAI backup"]);
  });

  it("flags a rejected key 'needs attention', notifies Super Admins once, and skips it afterwards", async () => {
    await resetHealth();
    scripts.set("Anthropic main", async () => {
      throw await providerError("invalid_auth");
    });
    const { callAi } = await import("@/modules/ai/client");
    await callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "hi" }] });
    await callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "hi" }] });
    expect(calls.map((c) => c.label)).toEqual(["Anthropic main", "OpenAI backup", "OpenAI backup"]);
    const anth = (await chainRows()).find((x) => x.label === "Anthropic main")!;
    expect(anth.needsAttention).toBe(true);
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const n = await db.select().from(notifications).where(and(eq(notifications.recipientId, ownerEmployeeId), eq(notifications.type, "ai.credential.attention")));
    expect(n).toHaveLength(1);
    expect(n[0].title).toMatch(/Anthropic main/);
    const svc = await import("@/modules/ai/credentials");
    expect((await svc.listCredentials(owner)).find((c) => c.label === "Anthropic main")!.state).toBe("needs_attention");
  });

  it("fails over on exhausted credit and overload, and skips a credential whose monthly cap would be crossed", async () => {
    await resetHealth();
    const svc = await import("@/modules/ai/credentials");
    scripts.set("Anthropic main", async () => {
      throw await providerError("insufficient_credit");
    });
    scripts.set("OpenAI backup", async () => {
      throw await providerError("overloaded");
    });
    scripts.set("Gemini", (req) => ok("from gemini", req.model, "gemini"));
    const { callAi } = await import("@/modules/ai/client");
    const r = await callAi({ taskKey: "generation" }, { system: [], messages: [{ role: "user", content: "x" }] });
    expect(r.provider).toBe("gemini");
    expect(r.model).toBe("gemini-4-neon"); // the Gemini credential's mapping for generation
    const rows = await chainRows();
    expect(rows.find((x) => x.label === "Anthropic main")!.coolingUntil!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000); // credit: an hour
    expect(rows.find((x) => x.label === "OpenAI backup")!.coolingUntil).not.toBeNull();

    // Cap: Gemini at $0.01 a month cannot take a call reserved at up to 32k output tokens.
    await resetHealth();
    const gem = rows.find((x) => x.label === "Gemini")!;
    scripts.set("Anthropic main", async () => {
      throw await providerError("rate_limited");
    });
    scripts.set("OpenAI backup", async () => {
      throw await providerError("rate_limited");
    });
    scripts.set("Grok", (req) => ok("from grok", req.model, "xai"));
    await svc.updateCredential(owner, gem.id, { label: "Gemini", modelMap: { generation: "gemini-4-neon" }, monthlyCapUsd: 0.01 });
    calls.length = 0;
    const capped = await callAi({ taskKey: "generation" }, { system: [], messages: [{ role: "user", content: "x" }] });
    expect(capped.provider).toBe("xai");
    expect(calls.map((c) => c.label)).toEqual(["Anthropic main", "OpenAI backup", "Grok"]);
  });

  it("stops at once on a bad request, and retries later (retryable) when every key is cooling", async () => {
    await resetHealth();
    scripts.set("Anthropic main", async () => {
      throw await providerError("bad_request");
    });
    const { callAi } = await import("@/modules/ai/client");
    expect(await failure(callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "x" }] }))).toMatch(/bad_request/);
    expect(calls.map((c) => c.label)).toEqual(["Anthropic main"]);

    for (const l of ["Anthropic main", "OpenAI backup", "Gemini", "Grok"])
      scripts.set(l, async () => {
        throw await providerError("rate_limited", 10_000);
      });
    const err = await callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err).toMatchObject({ retryable: true, kind: "rate_limited" });
    expect(String(err.message)).toMatch(/busy or cooling down/);
  });

  it("tells the caller to drop streamed text before trying the next key (no glued answers)", async () => {
    await resetHealth();
    scripts.set("Anthropic main", async (req) => {
      req.onText?.("partial from A");
      throw await providerError("overloaded");
    });
    scripts.set("OpenAI backup", (req) => {
      req.onText?.("full answer from B");
      return ok("full answer from B", req.model, "openai");
    });
    const { callAi } = await import("@/modules/ai/client");
    const events: string[] = [];
    const r = await callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "x" }], onText: (d) => events.push(d), onRestart: () => events.push("<reset>") });
    expect(r.text).toBe("full answer from B");
    expect(events).toEqual(["partial from A", "<reset>", "full answer from B"]);
    // Nothing streamed, nothing to reset.
    events.length = 0;
    await resetHealth();
    scripts.set("Anthropic main", async () => {
      throw await providerError("overloaded");
    });
    await callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "x" }], onText: (d) => events.push(d), onRestart: () => events.push("<reset>") });
    expect(events).toEqual(["full answer from B"]);
  });

  it("keeps structured output valid across providers: retry once on the same key, then fail over", async () => {
    await resetHealth();
    scripts.set("Anthropic main", (req) => ok('{"title": 42}', req.model, "anthropic"));
    scripts.set("OpenAI backup", (req) => ok('{"title":"Lead routing"}', req.model, "openai"));
    const { callAiJson } = await import("@/modules/ai/client");
    const { data, result } = await callAiJson(
      { taskKey: "analysis" },
      { system: [], messages: [{ role: "user", content: "title?" }], jsonSchema: { name: "t", schema: { type: "object", additionalProperties: false, properties: { title: { type: "string" } }, required: ["title"] } } },
      z.object({ title: z.string() }),
    );
    expect(data).toEqual({ title: "Lead routing" });
    expect(calls.map((c) => c.label)).toEqual(["Anthropic main", "Anthropic main", "OpenAI backup"]);
    expect(result.chainNote).toMatch(/OpenAI/);
  });

  it("never sends a staff legal name to any provider (egress guard runs before the chain)", async () => {
    await resetHealth();
    await makeCanaryEmployee();
    const { callAi } = await import("@/modules/ai/client");
    expect(await failure(callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: `Ask ${LEGAL_NAME_CANARY_FULL} about it` }] }))).toMatch(/legal name/);
    expect(calls).toEqual([]);
  });

  it("stops the whole chain (no failover) when the monthly budget would be crossed", async () => {
    await resetHealth();
    const { updateBudget } = await import("@/modules/ai/service");
    await updateBudget(owner, { monthlyBudgetUsd: 0.05, perRunCapUsd: 0, warnAtPercent: 80 });
    const { callAi } = await import("@/modules/ai/client");
    expect(await failure(callAi({ taskKey: "generation" }, { system: [], messages: [{ role: "user", content: "x" }] }))).toMatch(/BudgetStopError|budget is used up/);
    expect(calls).toEqual([]);
    await updateBudget(owner, { monthlyBudgetUsd: 250, perRunCapUsd: 15, warnAtPercent: 80 });
  });
});

describe("credential and chain tests (worker)", () => {
  it("a test with a rejected key marks the credential failed + needs attention; replacing the key and passing clears it", async () => {
    await resetHealth();
    const svc = await import("@/modules/ai/credentials");
    const grok = (await chainRows()).find((x) => x.label === "Grok")!;
    scripts.set("Grok", async () => {
      throw await providerError("invalid_auth");
    });
    await svc.requestCredentialTest(owner, grok.id);
    expect((await svc.listCredentials(owner)).find((c) => c.id === grok.id)!.state).toBe("testing");
    await drain();
    const after = (await svc.listCredentials(owner)).find((c) => c.id === grok.id)!;
    expect(after).toMatchObject({ state: "needs_attention", testStatus: "failed" });
    expect(after.testMessage).toBe("scripted invalid_auth");

    scripts.set("Grok", (req) => ok("OK", req.model, "xai"));
    await svc.rotateCredentialKey(owner, grok.id, "xai-ROTATED-" + "e".repeat(30) + "EEEE");
    await drain();
    const fixed = (await svc.listCredentials(owner)).find((c) => c.id === grok.id)!;
    expect(fixed).toMatchObject({ state: "working", last4: "EEEE", keyVersion: 2 });
    expect(seenKeys[seenKeys.length - 1]).toMatch(/^xai-ROTATED-/);
  });

  it("Test chain walks the order and reports each attempt", async () => {
    await resetHealth();
    const svc = await import("@/modules/ai/credentials");
    scripts.set("Anthropic main", async () => {
      throw await providerError("overloaded");
    });
    scripts.set("OpenAI backup", (req) => ok("OK", req.model, "openai"));
    const rows = await chainRows();
    await svc.setCredentialEnabled(owner, rows.find((x) => x.label === "Gemini")!.id, false);
    const { id } = await svc.requestChainTest(owner);
    await drain();
    const check = await svc.latestChainCheck(owner);
    expect(check).toMatchObject({ id, status: "ok", model: "gpt-6.2-astra" });
    expect(check!.message).toMatch(/OpenAI backup/);
    expect(check!.attempts.map((a) => [a.label, a.outcome])).toEqual([
      ["Gemini", "skipped:paused"],
      ["Anthropic main", "overloaded"],
      ["OpenAI backup", "ok"],
    ]);
    // Test usage is metered like any call, attributed to the credential.
    const { db } = await import("@/platform/db/client");
    const { aiUsageEvents } = await import("@/modules/ai/schema");
    const tests = await db.select().from(aiUsageEvents).where(eq(aiUsageEvents.taskKey, "chain_test"));
    expect(tests.length).toBeGreaterThan(0);
    expect(tests.every((u) => u.credentialId)).toBe(true);
  });
});

describe("many keys per provider (the point of the chain)", () => {
  const SECOND = {
    anthropic: "sk-ant-api03-CHAINCANARY-" + "g".repeat(30) + "A2A2",
    openai: "sk-proj-CHAINCANARY-" + "h".repeat(30) + "B2B2",
    gemini: "AIzaSyCHAINCANARY" + "i".repeat(18) + "C2C2",
    xai: "xai-CHAINCANARY-" + "j".repeat(30) + "D2D2",
  };
  const FAMILY = { anthropic: "anthropic", openai: "openai", gemini: "gemini", xai: "xai" } as const;

  it("holds two keys for each of the four providers and fails over between keys of the same provider", async () => {
    await resetHealth();
    const svc = await import("@/modules/ai/credentials");
    const { callAi } = await import("@/modules/ai/client");
    // Only the new pairs serve this test.
    for (const r of await chainRows()) await svc.setCredentialEnabled(owner, r.id, false);
    const ids: Record<string, string> = {};
    for (const p of ["anthropic", "openai", "gemini", "xai"] as const) {
      for (const [n, key] of [
        [1, KEYS[p]],
        [2, SECOND[p]],
      ] as const) {
        const label = `${p} #${n}`;
        scripts.set(label, (req) => ok(`from ${label}`, req.model, FAMILY[p]));
        ids[label] = (await svc.createCredential(owner, { type: p, label, apiKey: key })).id;
      }
    }
    await drain();
    const list = await svc.listCredentials(owner);
    for (const p of ["anthropic", "openai", "gemini", "xai"]) {
      expect(list.filter((c) => c.label.startsWith(`${p} #`)).map((c) => c.state)).toEqual(["working", "working"]);
    }
    const { db } = await import("@/platform/db/client");
    const { vaultSecrets } = await import("@/modules/vault/schema");
    const active = await db.select().from(vaultSecrets).where(and(eq(vaultSecrets.kind, "ai_provider"), eq(vaultSecrets.provider, "anthropic"), eq(vaultSecrets.status, "active")));
    expect(active.length).toBeGreaterThanOrEqual(3); // "Anthropic main" + both new Anthropic keys

    for (const p of ["anthropic", "openai", "gemini", "xai"] as const) {
      // Only this provider's pair is on; its first key is out of credit.
      for (const [label, id] of Object.entries(ids)) await svc.setCredentialEnabled(owner, id, label.startsWith(`${p} #`));
      scripts.set(`${p} #1`, async () => {
        throw await providerError("insufficient_credit");
      });
      calls.length = 0;
      const r = await callAi({ taskKey: "chat" }, { system: [], messages: [{ role: "user", content: "hi" }] });
      expect(calls.map((c) => c.label)).toEqual([`${p} #1`, `${p} #2`]);
      expect(r.text).toBe(`from ${p} #2`);
      expect(r.provider).toBe(FAMILY[p]);
      expect(r.credentialId).toBe(ids[`${p} #2`]);
    }
    // Rotating one Anthropic key leaves the other untouched.
    await svc.rotateCredentialKey(owner, ids["anthropic #1"], "sk-ant-api03-CHAINCANARY-" + "k".repeat(30) + "A3A3");
    const after = await svc.listCredentials(owner);
    expect(after.find((c) => c.id === ids["anthropic #1"])!.last4).toBe("A3A3");
    expect(after.find((c) => c.id === ids["anthropic #2"])!.last4).toBe("A2A2");
  });

  it("the old one-key-per-provider form never touches a chain key and is closed while the chain holds keys", async () => {
    const vault = await import("@/modules/vault/service");
    const svc = await import("@/modules/ai/credentials");
    const chain = await svc.listCredentials(owner);
    const anth = chain.find((c) => c.label === "anthropic #2")!;
    expect(await failure(vault.saveProviderKey(owner, { provider: "anthropic", apiKey: "sk-ant-api03-LEGACY-" + "z".repeat(30) + "9999" }))).toMatch(/credential chain/);
    expect((await svc.listCredentials(owner)).find((c) => c.id === anth.id)!.last4).toBe("A2A2");
    // The legacy list and actions never show or act on chain keys.
    expect(await vault.listProviderKeys(owner)).toEqual([]);
    const secretId = (await chainRows()).find((r) => r.id === anth.id)!.secretId;
    expect(await failure(vault.requestSecretCheck(owner, secretId))).toMatch(/credential chain/);
    expect(await failure(vault.revokeProviderKey(owner, secretId))).toMatch(/credential chain/);
  });

  it("adding, replacing or removing a key needs vault.manage as well as ai.manage", async () => {
    const svc = await import("@/modules/ai/credentials");
    const aiOnly: Actor = { ...owner, permissions: new Map([...owner.permissions].filter(([p]) => p !== "vault.manage")) };
    const vaultOnly: Actor = { ...owner, permissions: new Map([...owner.permissions].filter(([p]) => p !== "ai.manage")) };
    const target = (await svc.listCredentials(owner)).find((c) => c.label === "xai #2")!;
    expect(await failure(svc.createCredential(aiOnly, { type: "xai", label: "x", apiKey: SECOND.xai }))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.rotateCredentialKey(aiOnly, target.id, SECOND.xai))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.removeCredential(aiOnly, target.id))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.createCredential(vaultOnly, { type: "xai", label: "x", apiKey: SECOND.xai }))).toMatch(/FORBIDDEN/);
    // Chain settings stay with ai.manage alone.
    await svc.setCredentialEnabled(aiOnly, target.id, false);
    await svc.setCredentialEnabled(aiOnly, target.id, true);
  });
});
