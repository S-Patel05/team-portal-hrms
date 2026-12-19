import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { eq, inArray } from "drizzle-orm";
import { defineJob, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { db } from "@/platform/db/client";
import { env } from "@/platform/env";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { employees } from "@/modules/org/schema";
import { DEFAULT_MODEL } from "@/modules/ai/types";
import { aiCredentials } from "@/modules/ai/schema";
import { vaultSecrets } from "./schema";
import { CHECK_SECRET_JOB } from "./service";
import { withSecret } from "./broker";

/**
 * Live check of a provider key, in the worker (the only process that can decrypt it).
 * Uses the free Models endpoint, so checking a key spends no tokens.
 */
export async function checkProviderSecret(secretId: string): Promise<void> {
  const [secret] = await db.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId));
  // Legacy single keys only: chain keys (any provider, compatible endpoints included) are tested by
  // the chain's own job against their own endpoint, and their state lives on the chain row.
  if (!secret || secret.kind !== "ai_provider" || secret.status !== "active" || !["anthropic", "openai"].includes(secret.provider)) return;
  const [chain] = await db.select({ id: aiCredentials.id }).from(aiCredentials).where(eq(aiCredentials.secretId, secretId)).limit(1);
  if (chain) return;
  const set = async (checkStatus: "ok" | "failed" | "unchecked", checkMessage: string) =>
    db.update(vaultSecrets).set({ checkStatus, checkMessage, checkedAt: new Date() }).where(eq(vaultSecrets.id, secretId));

  if (env().AI_PROVIDER === "fake") {
    await set("unchecked", "Stored and decryptable by the worker. Live check skipped while AI_PROVIDER=fake.");
    await withSecret(secretId, { purpose: "vault.check", kind: "ai_provider" }, async (h) => h.use((v) => v.length));
    return;
  }
  try {
    await withSecret(secretId, { purpose: "vault.check", kind: "ai_provider" }, async (h) => {
      if (secret.provider === "anthropic") {
        const client = h.use((apiKey) => new Anthropic({ apiKey, maxRetries: 1, timeout: 20_000 }));
        await client.models.retrieve(DEFAULT_MODEL);
      } else {
        const client = h.use((apiKey) => new OpenAI({ apiKey, maxRetries: 1, timeout: 20_000 }));
        await client.models.list();
      }
    });
    await set("ok", "The provider accepted this key.");
  } catch (err) {
    const message =
      err instanceof Anthropic.AuthenticationError || err instanceof OpenAI.AuthenticationError
        ? "The provider rejected this key."
        : err instanceof Anthropic.NotFoundError
          ? `The key works but cannot see ${DEFAULT_MODEL}.`
          : "The provider could not be reached; try the check again later.";
    logger.warn({ secretId, provider: secret.provider, status: (err as { status?: number }).status }, "provider key check failed");
    await set("failed", message);
    const admins = await db.select({ id: employees.id }).from(employees).where(inArray(employees.role, ["super_admin"]));
    await notify({
      to: admins.map((a) => a.id),
      type: "ai.key.check_failed",
      title: `The ${secret.provider === "anthropic" ? "Anthropic" : "OpenAI"} key failed its check`,
      body: message,
      href: "/admin/ai",
      dedupeKey: `key-check:${secretId}:${secret.currentVersion}`,
    });
  }
}

/** Module "vault" background jobs. Owner: ENGINE. */
export const jobs: JobDefinition[] = [
  defineJob<{ secretId: string }>({
    name: CHECK_SECRET_JOB,
    handler: async ({ secretId }) => checkProviderSecret(secretId),
    retryLimit: 1,
  }),
] as JobDefinition[];
export const subscribers: EventSubscriber[] = [];
