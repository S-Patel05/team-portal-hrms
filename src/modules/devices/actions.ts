"use server";

/**
 * Connected devices: the Connect page's one action and Disconnect (EXT-01, EXT-02). Server
 * actions carry Next's own Origin check, so only portal pages can call them; the Connect action
 * needs the person's real portal session (never "view as", never a connected browser).
 */
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { chromeExtensionId } from "@/contracts/ext";
import { defineAction } from "@/platform/http/action";
import { connectCodeStatus, createConnectCode, revokeAllDevicesOf, revokeDevice } from "./service";

function refresh(employeeId?: string) {
  revalidatePath("/settings/devices");
  revalidatePath("/admin/devices");
  if (employeeId) revalidatePath(`/people/${employeeId}`);
}

export const connectExtensionAction = defineAction({
  name: "device.connect.approve",
  input: z.object({
    extensionId: chromeExtensionId,
    challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Not a PKCE challenge"),
    device: z.string().max(80).nullish(),
    scope: z.string().max(200).nullish(),
  }),
  handler: async ({ actor, input }) => {
    const ua = (await headers()).get("user-agent");
    const c = await createConnectCode(actor, input, { userAgent: ua });
    refresh();
    return { code: c.code, expiresAt: c.expiresAt.toISOString(), deviceLabel: c.deviceLabel };
  },
});

/** The Connect page polls this after handing the code to the extension (own codes only). */
export const connectStatusAction = defineAction({
  name: "device.connect.status",
  input: z.object({ code: z.string().startsWith("kwx_ac_").max(200) }),
  handler: async ({ actor, input }) => ({ state: await connectCodeStatus(actor, input.code) }),
});

export const disconnectDeviceAction = defineAction({
  name: "device.revoke",
  input: z.object({ id: z.string().uuid(), employeeId: z.string().uuid().optional() }),
  handler: async ({ actor, input }) => {
    const r = await revokeDevice(actor, input.id);
    refresh(input.employeeId);
    return r;
  },
});

export const disconnectAllDevicesAction = defineAction({
  name: "device.revoke_all",
  input: z.object({ employeeId: z.string().uuid() }),
  handler: async ({ actor, input }) => {
    const n = await revokeAllDevicesOf(actor, input.employeeId);
    refresh(input.employeeId);
    return { disconnected: n };
  },
});
