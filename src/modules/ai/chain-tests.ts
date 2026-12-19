import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { logger } from "@/platform/logger";
import { VaultAccessError, withSecret } from "@/modules/vault/broker";
import { aiChainChecks, aiCredentials } from "./schema";
import { BudgetStopError, providerFactory, reserveBudget, settle } from "./client";
import { estimateCostMicros, estimateTokens } from "./cost";
import { resolvePrice } from "./settings";
import { clearCredentialHealth, loadChain, markCredentialFailure, markCredentialSuccess, toChainCredential } from "./chain-store";
import { CredentialSkip, credentialModelFor, runChain, type ChainCredential, type ChainTask } from "./chain";
import { AiProviderError, type GenerateRequest, type GenerateResult } from "./providers/types";
import { credentialFamily, monthKey, PROVIDER_DEFAULT_MODELS } from "./types";

/**
 * Credential and chain tests (worker only: the key is decrypted here). A test is one tiny request
 * (16 output tokens: the smallest every provider accepts, a fraction of a cent) to the model the
 * credential would run for analysis, so it proves the key, the model access AND the credit, which a
 * free model-list call would not. Its usage is metered like any call (task "chain_test"), and like
 * any call it respects the monthly budget and the credential's own cap (a capped key is skipped).
 */

const TEST_REQUEST: Omit<GenerateRequest, "model"> = {
  effort: "low",
  maxOutputTokens: 16,
  system: [],
  messages: [{ role: "user", content: "Reply with the single word OK." }],
};

function testTask(cred: ChainCredential): ChainTask {
  const provider = credentialFamily(cred.type);
  return { taskKey: "chain_test", provider, model: PROVIDER_DEFAULT_MODELS[provider] };
}

const TEST_CTX = { taskKey: "chain_test" } as const;

async function attempt(cred: ChainCredential, model: string): Promise<GenerateResult> {
  const provider = credentialFamily(cred.type);
  const month = monthKey();
  const price = await resolvePrice(provider, model);
  const estimate = estimateCostMicros(estimateTokens(String(TEST_REQUEST.messages[0].content)) + 16, TEST_REQUEST.maxOutputTokens, price);
  // Budget and the credential's cap first (BudgetStopError / CredentialSkip), as for a real call.
  const reservation = await reserveBudget(TEST_CTX, month, estimate, cred.id ? { id: cred.id, capMicros: cred.monthlyCapMicros } : null);
  const started = Date.now();
  let result: GenerateResult | null = null;
  try {
    result = await withSecret(cred.secretId, { purpose: "ai.credential.test", kind: "ai_provider" }, (h) => h.use((key) => providerFactory()(cred, key)).generate({ ...TEST_REQUEST, model }));
    return result;
  } catch (err) {
    if (err instanceof VaultAccessError) throw new AiProviderError("The vault refused this credential’s key. Replace the key.", false, undefined, "invalid_auth");
    throw err;
  } finally {
    const r = result;
    await settle(reservation.reservationId, TEST_CTX, { provider, model, credentialId: cred.id }, r, r ? "ok" : "error", Date.now() - started, month).catch((e) => {
      logger.warn({ err: e }, "test usage record failed");
      return 0;
    });
  }
}

function safeMessage(err: unknown): { kind: string; message: string } {
  if (err instanceof AiProviderError) return { kind: err.kind, message: err.message };
  if (err instanceof BudgetStopError) return { kind: "budget", message: `Not tested: ${err.message}` };
  if (err instanceof CredentialSkip) return { kind: "cap", message: `Not tested: ${err.message}` };
  return { kind: "other", message: "The test could not run. Check the worker log." };
}

/** Test one credential; updates its test status and health (a rejected key → needs attention + notice). */
export async function testCredential(credentialId: string): Promise<void> {
  const [row] = await db.select().from(aiCredentials).where(eq(aiCredentials.id, credentialId)).limit(1);
  if (!row || row.removedAt) return;
  const cred = toChainCredential(row);
  const model = credentialModelFor(cred, testTask(cred));
  const now = new Date();
  try {
    const result = await attempt(cred, model);
    await db.transaction(async (tx) => {
      await clearCredentialHealth(tx, credentialId);
      await tx
        .update(aiCredentials)
        .set({ testStatus: "ok", testMessage: `${result.model} answered.`, testedAt: now, lastSuccessAt: now, lastError: null, lastErrorKind: null })
        .where(eq(aiCredentials.id, credentialId));
    });
  } catch (err) {
    const { kind, message } = safeMessage(err);
    logger.warn({ credentialId, kind }, "AI credential test failed");
    await db.update(aiCredentials).set({ testStatus: "failed", testMessage: message, testedAt: now }).where(eq(aiCredentials.id, credentialId));
    if (err instanceof AiProviderError) await markCredentialFailure(credentialId, err, now);
  }
}

/** Walk the whole chain with a tiny request, as a real call would (paused / flagged / cooling are skipped). */
export async function testChain(checkId: string): Promise<void> {
  const [check] = await db.select().from(aiChainChecks).where(eq(aiChainChecks.id, checkId)).limit(1);
  if (!check || check.status !== "testing") return;
  const creds = await loadChain();
  const done = (values: Partial<typeof aiChainChecks.$inferInsert>) => db.update(aiChainChecks).set({ ...values, finishedAt: new Date() }).where(eq(aiChainChecks.id, checkId));
  if (creds.length === 0) {
    await done({ status: "failed", message: "The chain is empty. Add an API key first." });
    return;
  }
  const first = creds[0];
  try {
    const out = await runChain(creds, testTask(first), {
      attempt,
      onFailure: (c, _m, err) => markCredentialFailure(c.id, err),
      onSuccess: (c) => markCredentialSuccess(c.id),
    });
    await done({
      status: "ok",
      answeredBy: out.credential.id,
      model: out.result.model,
      attempts: out.attempts.map((a) => ({ credentialId: a.credentialId ?? "", label: a.label, outcome: a.outcome, message: a.message })),
      message: `“${out.credential.label}” answered with ${out.result.model}.`,
    });
  } catch (err) {
    const attempts = (err as { attempts?: { credentialId: string | null; label: string; outcome: string; message: string }[] }).attempts ?? [];
    await done({
      status: "failed",
      attempts: attempts.map((a) => ({ credentialId: a.credentialId ?? "", label: a.label, outcome: a.outcome, message: a.message })),
      message: err instanceof AiProviderError || err instanceof BudgetStopError ? err.message.slice(0, 500) : "The chain test could not run.",
    });
  }
}
