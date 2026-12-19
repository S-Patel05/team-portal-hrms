"use server";

/**
 * Module "brandkit" server actions (DOC-01). Owner: EXPORTS. Every action is gated on
 * brandkit.manage here and again in the service.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import { DomainError } from "@/platform/errors";
import * as svc from "./service";
import { ASSET_SLOTS, kitDetailsSchema, kitLegalSchema, kitSignersSchema } from "./model";

const done = <T>(v: T) => {
  revalidatePath("/admin/brand-kit");
  return v;
};

export const startKitDraftAction = defineAction({
  name: "brandkit.draft.start",
  permission: "brandkit.manage",
  input: z.object({}),
  handler: async ({ actor }) => done(await svc.startDraft(actor)),
});

export const saveKitDetailsAction = defineAction({
  name: "brandkit.draft.details",
  permission: "brandkit.manage",
  input: kitDetailsSchema,
  handler: async ({ actor, input }) => done(await svc.updateDraftDetails(actor, input)),
});

export const saveKitLegalAction = defineAction({
  name: "brandkit.draft.legal",
  permission: "brandkit.manage",
  input: kitLegalSchema,
  handler: async ({ actor, input }) => done(await svc.updateDraftLegal(actor, input)),
});

/** Who may issue signed client copies with the draft kit (only the Owner may change it; the service checks). */
export const saveKitSignersAction = defineAction({
  name: "brandkit.draft.signers",
  permission: "brandkit.manage",
  input: kitSignersSchema,
  handler: async ({ actor, input }) => done(await svc.updateDraftSignedCopyIssuers(actor, input)),
});

export const uploadKitAssetAction = defineAction({
  name: "brandkit.draft.asset",
  permission: "brandkit.manage",
  input: z.instanceof(FormData),
  handler: async ({ actor, input }) => {
    const slot = z.enum(ASSET_SLOTS).parse(input.get("slot"));
    const file = await fileFromFormData(input);
    if (!file) throw new DomainError("Choose a PNG or JPEG image to upload.");
    return done(await svc.uploadDraftAsset(actor, slot, file));
  },
});

export const removeKitAssetAction = defineAction({
  name: "brandkit.draft.asset.remove",
  permission: "brandkit.manage",
  input: z.object({ slot: z.enum(ASSET_SLOTS) }),
  handler: async ({ actor, input }) => done(await svc.removeDraftAsset(actor, input.slot)),
});

export const publishKitAction = defineAction({
  name: "brandkit.publish",
  permission: "brandkit.manage",
  input: z.object({ changeNote: z.string().max(500) }),
  handler: async ({ actor, input }) => done(await svc.publishDraft(actor, input)),
});

export const discardKitDraftAction = defineAction({
  name: "brandkit.draft.discard",
  permission: "brandkit.manage",
  input: z.object({}),
  handler: async ({ actor }) => done(await svc.discardDraft(actor)),
});
