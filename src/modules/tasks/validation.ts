/** Client-safe zod schemas shared by the action-item forms and server actions. */
import { z } from "zod";
import { ACTION_ITEM_LINK_TYPES, ACTION_ITEM_PRIORITIES, ACTION_ITEM_STATUSES } from "./schema-constants";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Use a valid date");

export const statusSchema = z.enum(ACTION_ITEM_STATUSES);
export const prioritySchema = z.enum(ACTION_ITEM_PRIORITIES);

export const assigneeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("self") }),
  z.object({ type: z.literal("employee"), employeeId: z.string().uuid() }),
  z.object({ type: z.literal("team"), teamId: z.string().uuid() }),
]);
export type AssigneeInput = z.infer<typeof assigneeSchema>;

export const titleSchema = z.string().trim().min(1, "Give the item a title").max(200, "Keep the title under 200 characters");
export const descriptionSchema = z
  .string()
  .trim()
  .max(5000, "Keep the description under 5,000 characters")
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));
/** For updates: undefined = unchanged, "" or null = clear. */
export const descriptionPatchSchema = z.string().trim().max(5000, "Keep the description under 5,000 characters").nullable().optional();

export const createItemSchema = z.object({
  title: titleSchema,
  description: descriptionSchema,
  priority: prioritySchema.default("medium"),
  dueDate: isoDate.nullable().optional(),
  assignee: assigneeSchema.default({ type: "self" }),
  /** Optional portal link (project / spec / requirement) added on creation. */
  link: z.string().trim().max(500).optional(),
});
export type CreateItemInput = z.input<typeof createItemSchema>;

export const updateItemSchema = z.object({
  id: z.string().uuid(),
  title: titleSchema.optional(),
  description: descriptionPatchSchema,
  priority: prioritySchema.optional(),
  dueDate: isoDate.nullable().optional(),
});

export const setStatusSchema = z
  .object({
    id: z.string().uuid(),
    status: statusSchema,
    blockedReason: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.status !== "blocked" || (v.blockedReason && v.blockedReason.length > 0), {
    path: ["blockedReason"],
    message: "Say what is blocking this so your lead can help",
  });

export const reassignSchema = z.object({ id: z.string().uuid(), assignee: assigneeSchema });

export const commentSchema = z.object({
  itemId: z.string().uuid(),
  body: z.string().trim().min(1, "Write a comment first").max(4000, "Keep comments under 4,000 characters"),
});

export const addLinkSchema = z.object({
  itemId: z.string().uuid(),
  /** A portal URL/path (preferred) — or explicit type + ids. */
  url: z.string().trim().max(500).optional(),
  entityType: z.enum(ACTION_ITEM_LINK_TYPES).optional(),
  entityId: z.string().trim().max(64).optional(),
  projectId: z.string().trim().max(64).optional(),
  refKey: z.string().trim().max(40).optional(),
  label: z.string().trim().max(160).optional(),
});

export const VIEWS = ["mine", "assigned", "team"] as const;
export type ItemView = (typeof VIEWS)[number];
export const DUE_FILTERS = ["any", "overdue", "today", "week", "none"] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

export const listFilterSchema = z.object({
  view: z.enum(VIEWS).default("mine"),
  status: z.array(statusSchema).optional(),
  priority: z.array(prioritySchema).optional(),
  due: z.enum(DUE_FILTERS).default("any"),
  assigneeId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(500).default(200),
});
export type ListFilter = z.input<typeof listFilterSchema>;
