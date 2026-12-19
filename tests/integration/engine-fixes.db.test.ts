import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import { buildZip, unmappedFontPdf } from "../helpers/pdf-fixtures";
import type { Actor } from "@/platform/authz/actor";
import type { AiProvider, GenerateRequest, GenerateResult } from "@/modules/ai/providers/types";

/**
 * Regression tests for ENGINE review findings: chat transcript order and prompt window,
 * budget reservations under parallel calls (AIP-04), unpriced refusal-fallback models
 * (AIP-03), real PDF text layers and decompression bombs on the worker path (ENG-02).
 */

let t: TestDb;
let manager: Actor;
let member: Actor;
let superAdminId: string;
let projectId: string;

async function drain(max = 400) {
  const { db } = await import("@/platform/db/client");
  const { outbox } = await import("@/platform/outbox/schema");
  const { advanceRun, runStep } = await import("@/modules/engine/runner");
  for (let i = 0; i < max; i++) {
    const [row] = await db
      .select()
      .from(outbox)
      .where(and(isNull(outbox.dispatchedAt), eq(outbox.kind, "job")))
      .orderBy(asc(outbox.createdAt))
      .limit(1);
    if (!row) return;
    await db.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id));
    const p = row.payload as Record<string, string>;
    if (row.name === "engine.advance-run") await advanceRun(p.runId);
    else if (row.name === "engine.run-step") await runStep(p.runId, p.stepKey).catch(() => undefined);
  }
  throw new Error("outbox did not drain");
}

function usage(outputTokens: number) {
  return { inputTokens: 1000, outputTokens, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, thinkingTokens: 0 };
}

/** A provider that answers after `delayMs`, so parallel calls overlap. */
class SlowProvider implements AiProvider {
  readonly id = "fake" as const;
  constructor(
    private readonly delayMs: number,
    private readonly iterations: (req: GenerateRequest) => GenerateResult["iterations"] = (req) => [{ model: req.model, usage: usage(100) }],
  ) {}
  async generate(req: GenerateRequest): Promise<GenerateResult> {
    await new Promise((r) => setTimeout(r, this.delayMs));
    return { provider: "fake", model: req.model, text: "{}", stopReason: "end", iterations: this.iterations(req), requestId: null, raw: [] };
  }
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker";
  const { resetKeyProviderCache } = await import("@/platform/crypto/keys");
  resetKeyProviderCache();
  await import("@/modules/engine/jobs");
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  const { FakeProvider } = await import("@/modules/ai/providers/fake");
  setFakeProviderForTests(new FakeProvider({ chunkDelayMs: 0 }));
  const { seed: aiSeed } = await import("@/modules/ai/seed");
  const { db } = await import("@/platform/db/client");
  await aiSeed!.run({ db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined });
  manager = await actorFor((await makeEmployee({ role: "manager", name: "Tobias Fixer" })).id);
  member = await actorFor((await makeEmployee({ role: "employee", name: "Ivy Fixer" })).id);
  superAdminId = (await makeEmployee({ role: "super_admin", name: "Morgan Fixer" })).id;
  const clients = await import("@/modules/clients/service");
  const c = await clients.createClient(manager, { name: "Harbor Fuel Dock" });
  projectId = (await clients.createProject(manager, { clientId: c.id, name: "Fuel orders", type: "integration", ownerId: manager.employeeId, memberIds: [member.employeeId] })).id;
});

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  delete process.env.KW_PROCESS;
  await t?.drop();
});

describe("chat transcript (ENG-03)", () => {
  it("lists a question before its reply although both rows share one created_at", async () => {
    const chat = await import("@/modules/engine/chat");
    const { userMessageId, replyMessageId } = await chat.sendChatMessage(member, projectId, "What does the client need to sync?");
    await drain();
    const msgs = await chat.listChatMessages(member, projectId);
    const user = msgs.find((m) => m.id === userMessageId)!;
    const reply = msgs.find((m) => m.id === replyMessageId)!;
    expect(user.createdAt.getTime()).toBe(reply.createdAt.getTime());
    expect(msgs.indexOf(user)).toBeLessThan(msgs.indexOf(reply));
  });

  it("keeps answering past a 30-message history: the prompt window always starts on a user turn", async () => {
    const chat = await import("@/modules/engine/chat");
    for (let i = 0; i < 16; i++) {
      const { userMessageId, replyMessageId } = await chat.sendChatMessage(member, projectId, `Follow-up question number ${i + 1}?`);
      const history = await chat.chatHistoryForPrompt(projectId, userMessageId);
      expect(history.length).toBeLessThanOrEqual(30);
      expect(history[0].role).toBe("user");
      expect(history.at(-1)!.id).toBe(userMessageId);
      await drain();
      const reply = (await chat.listChatMessages(member, projectId)).find((m) => m.id === replyMessageId)!;
      // The fake provider rejects an assistant-first conversation exactly like the Messages API.
      expect(reply.status).toBe("complete");
    }
  });

  it("drops a leading assistant turn after trimming", async () => {
    const { promptWindow } = await import("@/modules/engine/chat");
    const turns = Array.from({ length: 31 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant" }));
    const window = promptWindow(turns.slice(0, 31), 30);
    expect(window[0].role).toBe("user");
    expect(window.length).toBe(29);
  });
});

describe("budget reservations (AIP-04)", () => {
  it("admits only as many parallel calls of one run as its cap covers", async () => {
    const { callAi, setFakeProviderForTests, BudgetStopError } = await import("@/modules/ai/client");
    const { db } = await import("@/platform/db/client");
    const { aiBudgetReservations } = await import("@/modules/ai/schema");
    const { newId } = await import("@/platform/ids");
    setFakeProviderForTests(new SlowProvider(150));
    try {
      // Worst case per call: ~10 input tokens + 1,000 output tokens at $20/M ≈ 20,040 micros.
      let spent = 0;
      const runId = newId();
      const run = { capMicros: 30_000, spentMicros: async () => spent, addSpent: async (_c: unknown, m: number) => void (spent += m) };
      const req = { system: [{ text: "Answer briefly." }], messages: [{ role: "user" as const, content: "Hello?" }], maxOutputTokens: 1_000 };
      const results = await Promise.allSettled(Array.from({ length: 4 }, () => callAi({ taskKey: "chat", projectId, runId, run }, req)));
      const ok = results.filter((r) => r.status === "fulfilled");
      const stopped = results.filter((r) => r.status === "rejected" && r.reason instanceof BudgetStopError && r.reason.reason === "run_cap");
      expect(ok).toHaveLength(1);
      expect(stopped).toHaveLength(3);
      expect(spent).toBeGreaterThan(0);
      expect(spent).toBeLessThanOrEqual(run.capMicros);
      expect(await db.select().from(aiBudgetReservations)).toHaveLength(0);
    } finally {
      setFakeProviderForTests(null);
    }
  });

  it("admits only as many concurrent calls as the remaining monthly budget covers", async () => {
    const { callAi, setFakeProviderForTests } = await import("@/modules/ai/client");
    const { monthSpentMicros } = await import("@/modules/ai/settings");
    const { monthKey } = await import("@/modules/ai/types");
    const { db } = await import("@/platform/db/client");
    const { aiBudgetSettings } = await import("@/modules/ai/schema");
    const spent = await monthSpentMicros(monthKey());
    await db.update(aiBudgetSettings).set({ monthlyBudgetMicros: spent + 50_000 }).where(eq(aiBudgetSettings.id, "default"));
    setFakeProviderForTests(new SlowProvider(150));
    try {
      const req = { system: [{ text: "Answer briefly." }], messages: [{ role: "user" as const, content: "Hello?" }], maxOutputTokens: 1_000 };
      const results = await Promise.allSettled(Array.from({ length: 5 }, () => callAi({ taskKey: "chat", projectId }, req)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
      expect(await monthSpentMicros(monthKey())).toBeLessThanOrEqual(spent + 50_000);
    } finally {
      setFakeProviderForTests(null);
      await db.update(aiBudgetSettings).set({ monthlyBudgetMicros: 250_000_000 }).where(eq(aiBudgetSettings.id, "default"));
    }
  });

  it("ignores a reservation a crashed worker left behind once it expires", async () => {
    const { callAi } = await import("@/modules/ai/client");
    const { db } = await import("@/platform/db/client");
    const { aiBudgetReservations } = await import("@/modules/ai/schema");
    const { monthKey } = await import("@/modules/ai/types");
    await db.insert(aiBudgetReservations).values({ month: monthKey(), taskKey: "chat", amountMicros: 10_000_000_000, expiresAt: new Date(Date.now() - 1000) });
    const r = await callAi({ taskKey: "chat", projectId }, { system: [{ text: "Hi" }], messages: [{ role: "user", content: "Hello?" }], maxOutputTokens: 500 });
    expect(r.costMicros).toBeGreaterThan(0);
  });
});

describe("unpriced models (AIP-03)", () => {
  it("prices a refusal-fallback iteration at its own rate, and an unknown model at the task model's rate (never $0)", async () => {
    const { callAi, setFakeProviderForTests } = await import("@/modules/ai/client");
    const { db } = await import("@/platform/db/client");
    const { aiUsageEvents } = await import("@/modules/ai/schema");
    const { notifications } = await import("@/platform/notifications/schema");
    const runId = (await import("@/platform/ids")).newId();
    setFakeProviderForTests(
      new SlowProvider(0, (req) => [
        { model: req.model, usage: usage(0) },
        { model: "claude-opus-4-8", usage: usage(10_000) },
        { model: "claude-opus-4-7", usage: usage(10_000) },
      ]),
    );
    try {
      await callAi({ taskKey: "chat", projectId, runId }, { system: [{ text: "Hi" }], messages: [{ role: "user", content: "Hello?" }], maxOutputTokens: 500 });
    } finally {
      setFakeProviderForTests(null);
    }
    const rows = await db.select().from(aiUsageEvents).where(eq(aiUsageEvents.runId, runId));
    const by = new Map(rows.map((r) => [r.model, r]));
    // Seeded fallback target: $5/M input, $25/M output.
    expect(by.get("claude-opus-4-8")).toMatchObject({ unpriced: false, costMicros: 1000 * 5 + 10_000 * 25 });
    // Not in the table: costed as the task model (Opus 5.5, $4/$20), flagged, Super Admins told.
    expect(by.get("claude-opus-4-7")).toMatchObject({ unpriced: true, pricedAs: "claude-opus-5-5", costMicros: 1000 * 4 + 10_000 * 20 });
    const notes = await db.select().from(notifications).where(and(eq(notifications.recipientId, superAdminId), eq(notifications.type, "ai.price.unknown")));
    expect(notes).toHaveLength(1);
  });
});

describe("source extraction on the worker path (ENG-02)", () => {
  it("reads a Chrome-printed PDF as text, so the reader's verbatim quotes verify", async () => {
    const sources = await import("@/modules/engine/sources");
    const pdf = readFileSync(path.resolve(__dirname, "../fixtures/pdf/chrome-brief.pdf"));
    const s = await sources.uploadSource(member, projectId, { filename: "brief.pdf", body: pdf });
    await drain();
    const { source } = await sources.getSource(member, s.id);
    expect(source.status).toBe("ready");
    expect(source.extraction?.textLayer).toBe("reliable");
    expect(source.extractedText).toContain("The dock manager must approve every fuel order above 500 gallons before the pump is unlocked.");
    const facts = source.digest!.facts as { quote: string; quoteCheck?: string }[];
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.every((f) => f.quoteCheck === "exact")).toBe(true);
  });

  it("stores no garbage for a PDF without a usable text layer and marks the reader's quotes unverifiable", async () => {
    const { setFakeProviderForTests } = await import("@/modules/ai/client");
    const digest = { summary: "Fuel rules", documentType: "Brief", facts: [{ kind: "requirement", statement: "Approval over 500 gallons", quote: "The dock manager must approve every fuel order", locator: "p1" }], openQuestions: [], suspiciousInstructions: [] };
    const { FakeProvider } = await import("@/modules/ai/providers/fake");
    setFakeProviderForTests({ id: "fake", generate: (req) => new FakeProvider({ chunkDelayMs: 0 }).generate({ ...req, fake: () => JSON.stringify(digest) }) });
    try {
      const sources = await import("@/modules/engine/sources");
      const s = await sources.uploadSource(member, projectId, { filename: "scan.pdf", body: unmappedFontPdf() });
      await drain();
      const { source } = await sources.getSource(member, s.id);
      expect(source.status).toBe("ready");
      expect(source.extractedText).toBe("");
      expect(source.extraction?.textLayer).toBe("unreliable");
      expect((source.digest!.facts as { quoteCheck?: string }[]).map((f) => f.quoteCheck)).toEqual(["unverifiable"]);
    } finally {
      const { FakeProvider: F } = await import("@/modules/ai/providers/fake");
      setFakeProviderForTests(new F({ chunkDelayMs: 0 }));
    }
  });

  it("refuses a DOCX zip bomb with a clear message, without inflating it in the worker", async () => {
    const sources = await import("@/modules/engine/sources");
    const bomb = buildZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "word/document.xml", data: Buffer.alloc(80 * 1024 * 1024) },
    ]);
    const before = process.memoryUsage().rss;
    const s = await sources.uploadSource(member, projectId, { filename: "brief.docx", body: bomb });
    await drain();
    const { source } = await sources.getSource(member, s.id);
    expect(source.status).toBe("failed");
    expect(source.statusMessage).toMatch(/cannot be read safely/);
    expect(process.memoryUsage().rss - before).toBeLessThan(300 * 1024 * 1024);
  });
});
