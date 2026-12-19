"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { updateBudget, updateTaskSetting, upsertModelPrice } from "./service";
import {
  createCredential,
  removeCredential,
  reorderCredentials,
  requestChainTest,
  requestCredentialTest,
  rotateCredentialKey,
  setCredentialEnabled,
  updateCredential,
} from "./credentials";
import { AI_CREDENTIAL_TYPES, AI_EFFORTS, AI_PROVIDERS, MAPPED_TASK_KEYS } from "./types";

/** AI settings and credential-chain actions (AIP-01, AIP-02, AIP-04). All require `ai.manage`. Owner: ENGINE. */

const done = () => {
  revalidatePath("/admin/ai");
  return { ok: true };
};

export const updateTaskSettingAction = defineAction({
  name: "ai.task.update",
  permission: "ai.manage",
  input: z.object({
    taskKey: z.string(),
    provider: z.enum(AI_PROVIDERS),
    model: z.string().trim().min(1).max(100),
    effort: z.enum(AI_EFFORTS),
    maxOutputTokens: z.coerce.number().int().min(1024).max(128_000),
  }),
  handler: async ({ actor, input }) => {
    await updateTaskSetting(actor, input);
    return done();
  },
});

export const updateBudgetAction = defineAction({
  name: "ai.budget.update",
  permission: "ai.manage",
  input: z.object({
    monthlyBudgetUsd: z.coerce.number().min(0).max(1_000_000),
    perRunCapUsd: z.coerce.number().min(0).max(10_000),
    warnAtPercent: z.coerce.number().int().min(10).max(100),
  }),
  handler: async ({ actor, input }) => {
    await updateBudget(actor, input);
    return done();
  },
});

export const upsertModelPriceAction = defineAction({
  name: "ai.price.upsert",
  permission: "ai.manage",
  input: z.object({
    id: z.string().uuid().optional().nullable(),
    provider: z.enum(AI_PROVIDERS),
    modelId: z.string().trim().min(1).max(100),
    label: z.string().trim().max(120),
    inputUsd: z.coerce.number().min(0).max(1000),
    outputUsd: z.coerce.number().min(0).max(1000),
    cacheReadUsd: z.coerce.number().min(0).max(1000),
    cacheWrite5mUsd: z.coerce.number().min(0).max(1000),
    cacheWrite1hUsd: z.coerce.number().min(0).max(1000),
    active: z.boolean(),
  }),
  handler: async ({ actor, input }) => {
    await upsertModelPrice(actor, input);
    return done();
  },
});

// ------------------------------------------------------------------ credential chain

const modelMap = z.object(Object.fromEntries(MAPPED_TASK_KEYS.map((k) => [k, z.string().trim().max(100).optional()])) as Record<(typeof MAPPED_TASK_KEYS)[number], z.ZodOptional<z.ZodString>>).partial();
const authHeader = z.enum(["x-api-key", "bearer"]).optional().nullable();

export const createCredentialAction = defineAction({
  name: "ai.credential.create",
  permission: "ai.manage",
  input: z.object({
    type: z.enum(AI_CREDENTIAL_TYPES),
    label: z.string().max(80),
    apiKey: z.string().min(1, "Paste the key").max(4000),
    baseUrl: z.string().max(300).optional().nullable(),
    authHeader,
    modelMap,
    defaultModel: z.string().trim().max(100).optional().nullable(),
    monthlyCapUsd: z.coerce.number().min(0).max(1_000_000).default(0),
  }),
  handler: async ({ actor, input }) => {
    const { id } = await createCredential(actor, input);
    revalidatePath("/admin/ai");
    return { id };
  },
});

export const updateCredentialAction = defineAction({
  name: "ai.credential.update",
  permission: "ai.manage",
  input: z.object({
    id: z.string().uuid(),
    label: z.string().max(80),
    baseUrl: z.string().max(300).optional().nullable(),
    apiKey: z.string().max(4000).optional().nullable(),
    authHeader,
    modelMap,
    defaultModel: z.string().trim().max(100).optional().nullable(),
    monthlyCapUsd: z.coerce.number().min(0).max(1_000_000),
  }),
  handler: async ({ actor, input }) => {
    const { id, ...rest } = input;
    await updateCredential(actor, id, rest);
    return done();
  },
});

export const setCredentialEnabledAction = defineAction({
  name: "ai.credential.enable",
  permission: "ai.manage",
  input: z.object({ id: z.string().uuid(), enabled: z.boolean() }),
  handler: async ({ actor, input }) => {
    await setCredentialEnabled(actor, input.id, input.enabled);
    return done();
  },
});

export const reorderCredentialsAction = defineAction({
  name: "ai.credential.reorder",
  permission: "ai.manage",
  input: z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }),
  handler: async ({ actor, input }) => {
    await reorderCredentials(actor, input.ids);
    return done();
  },
});

export const rotateCredentialKeyAction = defineAction({
  name: "ai.credential.rotate",
  permission: "ai.manage",
  input: z.object({ id: z.string().uuid(), apiKey: z.string().min(1, "Paste the key").max(4000) }),
  handler: async ({ actor, input }) => {
    await rotateCredentialKey(actor, input.id, input.apiKey);
    return done();
  },
});

export const removeCredentialAction = defineAction({
  name: "ai.credential.remove",
  permission: "ai.manage",
  input: z.object({ id: z.string().uuid() }),
  handler: async ({ actor, input }) => {
    await removeCredential(actor, input.id);
    return done();
  },
});

export const testCredentialAction = defineAction({
  name: "ai.credential.test",
  permission: "ai.manage",
  input: z.object({ id: z.string().uuid() }),
  handler: async ({ actor, input }) => {
    await requestCredentialTest(actor, input.id);
    return done();
  },
});

export const testChainAction = defineAction({
  name: "ai.chain.test",
  permission: "ai.manage",
  input: z.object({}),
  handler: async ({ actor }) => {
    const { id } = await requestChainTest(actor);
    revalidatePath("/admin/ai");
    return { id };
  },
});
