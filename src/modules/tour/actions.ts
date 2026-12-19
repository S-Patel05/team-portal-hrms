"use server";

/** Tour progress actions (launch). Self only; refused in "view as" by defineAction. */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { resetMyTours, saveMyTourProgress, TOUR_STATUSES } from "./service";

export const saveTourProgressAction = defineAction({
  name: "tour.progress.save",
  input: z.object({ tourId: z.string().min(1).max(64), status: z.enum(TOUR_STATUSES), step: z.number().int().min(0).max(200) }),
  handler: async ({ actor, input }) => {
    await saveMyTourProgress(actor, input);
    return { ok: true };
  },
});

export const resetToursAction = defineAction({
  name: "tour.progress.reset",
  input: z.object({}),
  handler: async ({ actor }) => {
    await resetMyTours(actor);
    return { ok: true };
  },
});
