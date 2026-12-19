"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { requestSecretCheck, revokeProviderKey, saveProviderKey } from "./service";

/**
 * Vault actions (AIP-01, AIP-06). Keys are accepted write-only: the response carries the
 * masked view (last 4 + fingerprint), never the submitted value. Owner: ENGINE.
 */

export const saveProviderKeyAction = defineAction({
  name: "vault.provider-key.save",
  permission: "vault.manage",
  input: z.object({ provider: z.enum(["anthropic", "openai"]), apiKey: z.string().min(1, "Paste the key").max(400), label: z.string().max(120).optional() }),
  handler: async ({ actor, input }) => {
    const view = await saveProviderKey(actor, input);
    revalidatePath("/admin/ai");
    return { id: view.id, last4: view.last4, version: view.version };
  },
});

export const revokeProviderKeyAction = defineAction({
  name: "vault.provider-key.revoke",
  permission: "vault.manage",
  input: z.object({ secretId: z.string().uuid() }),
  handler: async ({ actor, input }) => {
    await revokeProviderKey(actor, input.secretId);
    revalidatePath("/admin/ai");
    return { ok: true };
  },
});

export const checkProviderKeyAction = defineAction({
  name: "vault.provider-key.check",
  permission: "vault.manage",
  input: z.object({ secretId: z.string().uuid() }),
  handler: async ({ actor, input }) => {
    await requestSecretCheck(actor, input.secretId);
    revalidatePath("/admin/ai");
    return { ok: true };
  },
});
