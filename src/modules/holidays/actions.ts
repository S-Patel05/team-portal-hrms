"use server";

/**
 * Module "holidays" server actions. Owner: LEAVE.
 * Every write returns how many leave requests the calendar change affects, so the admin
 * sees immediately that approved leave may need recounting (PITFALLS E3).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { calendarImpact } from "@/modules/leave/service";
import type { Actor } from "@/platform/authz";
import { HOLIDAY_KINDS } from "./schema";
import * as holidays from "./service";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

const holidayInput = z.object({
  calendarId: z.string().uuid("Choose a calendar"),
  date: isoDate,
  name: z.string().min(2, "Give the holiday a name").max(120),
  kind: z.enum(HOLIDAY_KINDS),
  provisional: z.boolean(),
  observedFor: isoDate.nullable().optional(),
  source: z.string().max(300).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});

function revalidate() {
  revalidatePath("/settings/leave", "layout");
  revalidatePath("/leave", "layout");
  revalidatePath("/dashboard");
}

async function impactCount(actor: Actor) {
  try {
    return (await calendarImpact(actor)).filter((r) => r.status === "approved").length;
  } catch {
    return 0;
  }
}

export const createHolidayAction = defineAction({
  name: "holiday.create",
  input: holidayInput,
  permission: "holidays.manage",
  async handler({ actor, input }) {
    const row = await holidays.createHoliday(actor, input);
    revalidate();
    return { id: row.id, affected: await impactCount(actor) };
  },
});

export const updateHolidayAction = defineAction({
  name: "holiday.update",
  input: holidayInput.extend({ id: z.string().uuid() }),
  permission: "holidays.manage",
  async handler({ actor, input }) {
    const { id, ...rest } = input;
    await holidays.updateHoliday(actor, id, rest);
    revalidate();
    return { id, affected: await impactCount(actor) };
  },
});

export const confirmHolidayAction = defineAction({
  name: "holiday.confirm",
  input: z.object({ id: z.string().uuid(), date: isoDate.optional() }),
  permission: "holidays.manage",
  async handler({ actor, input }) {
    await holidays.confirmHoliday(actor, input.id, input.date);
    revalidate();
    return { id: input.id, affected: await impactCount(actor) };
  },
});

export const deleteHolidayAction = defineAction({
  name: "holiday.delete",
  input: z.object({ id: z.string().uuid() }),
  permission: "holidays.manage",
  async handler({ actor, input }) {
    await holidays.deleteHoliday(actor, input.id);
    revalidate();
    return { id: input.id, affected: await impactCount(actor) };
  },
});

export const assignCalendarAction = defineAction({
  name: "holiday.calendar.assign",
  input: z.object({ employeeId: z.string().uuid(), calendarId: z.string().uuid().nullable() }),
  permission: "holidays.manage",
  async handler({ actor, input }) {
    await holidays.assignCalendar(actor, input.employeeId, input.calendarId);
    revalidate();
    return { ok: true };
  },
});
