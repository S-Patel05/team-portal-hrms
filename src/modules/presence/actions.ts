"use server";

/**
 * Module "presence" server actions (PRES-01/02). Owner: ATTENDANCE.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { clearStatus, setStatus, toPresenceDTO } from "./service";
import { EXPIRY_PRESETS, SETTABLE_STATUSES } from "./statuses";

export const setPresenceAction = defineAction({
  name: "presence.set",
  input: z.object({
    status: z.enum(SETTABLE_STATUSES),
    message: z.string().trim().max(100, "Keep it under 100 characters").nullish(),
    expiry: z.enum(EXPIRY_PRESETS).default("never"),
    untilTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm")
      .nullish(),
  }),
  permission: "presence.self",
  handler: async ({ actor, input }) => {
    const p = await setStatus(actor, { status: input.status, message: input.message ?? null, expiry: input.expiry, untilTime: input.untilTime ?? null });
    revalidatePath("/dashboard");
    return toPresenceDTO(p);
  },
});

export const clearPresenceAction = defineAction({
  name: "presence.clear",
  input: z.object({}).default({}),
  permission: "presence.self",
  handler: async ({ actor }) => {
    const p = await clearStatus(actor);
    revalidatePath("/dashboard");
    return toPresenceDTO(p);
  },
});

/** Palette shortcut: set a status with no message until changed (or until tomorrow for "off"). */
export async function paletteSetStatus(status: (typeof SETTABLE_STATUSES)[number]) {
  return setPresenceAction({ status, message: null, expiry: status === "off" ? "tomorrow" : status === "available" ? "never" : "1h", untilTime: null });
}

export async function paletteClearStatus() {
  return clearPresenceAction({});
}
