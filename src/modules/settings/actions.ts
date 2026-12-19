"use server";

/** Company settings actions (PLAT-07), owner PEOPLE. */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import { DomainError } from "@/platform/errors";
import { companySettingsSchema, removeCompanyLogo, updateCompanySettings, uploadCompanyLogo } from "./service";
import { requeueFailedEmails, sendTestEmail, verifyEmailConnection } from "./email";

export const updateCompanySettingsAction = defineAction({
  name: "settings.update",
  input: companySettingsSchema,
  permission: "settings.manage",
  handler: async ({ actor, input }) => {
    await updateCompanySettings(actor, input);
    return { ok: true };
  },
});

export const uploadLogoAction = defineAction({
  name: "settings.logo.update",
  input: z.instanceof(FormData),
  permission: "settings.manage",
  handler: async ({ actor, input }) => {
    const file = await fileFromFormData(input);
    if (!file) throw new DomainError("Choose an image to upload.");
    return uploadCompanyLogo(actor, file);
  },
});

export const removeLogoAction = defineAction({
  name: "settings.logo.remove",
  input: z.object({}).optional(),
  permission: "settings.manage",
  handler: async ({ actor }) => {
    await removeCompanyLogo(actor);
    return { ok: true };
  },
});

/** Email card: connect + authenticate with the mail server, sends nothing (audited in the service). */
export const verifyEmailConnectionAction = defineAction({
  name: "settings.email.verify",
  input: z.object({}).optional(),
  permission: "settings.manage",
  handler: async ({ actor }) => verifyEmailConnection(actor),
});

/** Email card: one test email to the clicking admin's own address (audited in the service). */
export const sendTestEmailAction = defineAction({
  name: "settings.email.test",
  input: z.object({}).optional(),
  permission: "settings.manage",
  handler: async ({ actor }) => sendTestEmail(actor),
});

/** Email card: re-queue failed (last 7 days) and stuck notification emails (audited in the service). */
export const requeueFailedEmailsAction = defineAction({
  name: "settings.email.requeue",
  input: z.object({}).optional(),
  permission: "settings.manage",
  handler: async ({ actor }) => requeueFailedEmails(actor),
});
