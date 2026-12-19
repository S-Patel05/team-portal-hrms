/** Client-safe zod schemas for EOD forms and actions. */
import { z } from "zod";

export const EOD_KINDS = ["done", "in_progress", "blocker", "tomorrow"] as const;
export type EodKind = (typeof EOD_KINDS)[number];

export const EOD_KIND_LABELS: Record<EodKind, string> = {
  done: "Done",
  in_progress: "In progress",
  blocker: "Blockers",
  tomorrow: "Plan for tomorrow",
};

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Use a valid date");

export const eodLineSchema = z.object({
  kind: z.enum(EOD_KINDS),
  text: z.string().trim().min(1).max(1000, "Keep each line under 1,000 characters"),
  actionItemId: z.string().uuid().nullable().optional(),
});
export type EodLineInput = z.infer<typeof eodLineSchema>;

export const saveReportSchema = z
  .object({
    workDate: isoDateSchema,
    lines: z.array(eodLineSchema).max(80, "That’s a lot of lines; keep the report focused"),
    /** Hours worked as minutes (0–1440). Required to submit. */
    minutesWorked: z.number().int().min(0).max(1440, "A day has at most 24 hours").nullable(),
    notes: z.string().trim().max(4000).nullable().optional().transform((v) => (v ? v : null)),
    submit: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.submit) return;
    if (v.minutesWorked === null) ctx.addIssue({ code: "custom", path: ["minutesWorked"], message: "Enter the hours you worked" });
    if (!v.lines.some((l) => l.kind === "done" || l.kind === "in_progress")) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "Add at least one thing you did or are working on" });
    }
  });
export type SaveReportInput = z.input<typeof saveReportSchema>;

export const eodCommentSchema = z.object({
  reportId: z.string().uuid(),
  body: z.string().trim().min(1, "Write a comment first").max(4000, "Keep comments under 4,000 characters"),
});

export const resolveBlockerSchema = z.object({
  itemId: z.string().uuid(),
  note: z.string().trim().max(1000).optional(),
});

export const teamDayFilterSchema = z.object({
  date: isoDateSchema.optional(),
  teamId: z.string().uuid().optional(),
});
