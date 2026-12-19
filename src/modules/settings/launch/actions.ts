"use server";

/** Launch checklist, roster import, welcome emails and first sign-in onboarding actions. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import { DomainError } from "@/platform/errors";
import { importRoster, previewRoster } from "@/modules/org/services/roster";
import { LAUNCH_STEP_IDS } from "./steps";
import { WELCOME_STEP_IDS } from "./welcome-steps";
import { sendWelcomeEmails, setLaunchStep, updateMemberOnboarding } from "./service";

export const setLaunchStepAction = defineAction({
  name: "launch.step.update",
  input: z.object({ stepId: z.enum(LAUNCH_STEP_IDS), choice: z.enum(["skipped", "confirmed", "clear"]) }),
  permission: "settings.manage",
  handler: async ({ actor, input }) => {
    const out = await setLaunchStep(actor, input.stepId, input.choice);
    revalidatePath("/setup");
    revalidatePath("/dashboard");
    return out;
  },
});

const flag = (form: FormData, name: string, fallback: boolean) => {
  const v = form.get(name);
  return v === null ? fallback : v === "1" || v === "true" || v === "on";
};

async function rosterFile(form: FormData) {
  const file = await fileFromFormData(form);
  if (!file) throw new DomainError("Choose a CSV or Excel file first.");
  return file;
}

/** Dry run: read and check the roster. Nothing is written. */
export const previewRosterAction = defineAction({
  name: "people.roster.preview",
  input: z.instanceof(FormData),
  permission: "people.manage",
  handler: async ({ actor, input }) => previewRoster(actor, await rosterFile(input), { createMissingTeams: flag(input, "createMissingTeams", true) }),
});

/** Create everyone in a file that passed the dry run; optionally send their welcome emails. */
export const importRosterAction = defineAction({
  name: "people.roster.import",
  input: z.instanceof(FormData),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    const result = await importRoster(actor, await rosterFile(input), {
      createMissingTeams: flag(input, "createMissingTeams", true),
      startOnboarding: flag(input, "startOnboarding", false),
    });
    let welcomed = 0;
    if (flag(input, "sendWelcome", false) && result.employeeIds.length) welcomed = (await sendWelcomeEmails(actor, { employeeIds: result.employeeIds })).sent;
    revalidatePath("/people");
    revalidatePath("/setup");
    return { ...result, welcomed };
  },
});

export const sendWelcomeEmailsAction = defineAction({
  name: "people.welcome.send",
  input: z.object({ employeeIds: z.array(z.string().uuid()).max(500).optional() }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    const out = await sendWelcomeEmails(actor, { employeeIds: input.employeeIds });
    revalidatePath("/setup");
    return out;
  },
});

/** The person's own first sign-in steps (no permission: everyone has their own row). */
export const updateWelcomeAction = defineAction({
  name: "welcome.update",
  input: z.object({ step: z.enum(WELCOME_STEP_IDS).optional(), done: z.boolean().optional(), skipped: z.boolean().optional(), dismissed: z.boolean().optional() }),
  handler: async ({ actor, input }) => {
    const out = await updateMemberOnboarding(actor, input);
    revalidatePath("/welcome");
    revalidatePath("/dashboard");
    return out;
  },
});
