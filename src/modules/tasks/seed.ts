import { sql } from "drizzle-orm";
import type { SeedContext, SeedModule } from "@/platform/seed-types";
import { addDaysToDate, todayIn, zonedInstant } from "@/platform/time";
import { actionItemComments, actionItemEvents, actionItemLinks, actionItems, type ActionItemPriority, type ActionItemStatus } from "./schema";

/** Sample data: the demo team works in this zone (an example, not a default). */
const SEED_TZ = "Asia/Kolkata";

/**
 * Module "tasks" idempotent seed: a realistic week of Example Co action items (Atlas pod work,
 * TableTop v2 and client discovery, design hand-offs, ops follow-ups), with history, comments and
 * links to a seeded project and a TableTop v2 spec requirement (resolved at seed time).
 * Skips entirely when any action item already exists. Owner: WORK.
 */
type SeedItem = {
  key: string;
  title: string;
  description?: string;
  creator: string;
  assignee?: string;
  team?: string;
  priority: ActionItemPriority;
  status: ActionItemStatus;
  /** Due date offset in days from today (IST); null = no due date. */
  due: number | null;
  blockedReason?: string;
  /** Days ago the item was created. */
  createdAgo: number;
  /** For done items: days ago completed (0 = today) and local time. */
  completed?: { ago: number; at: string };
  startedAgo?: number;
  comments?: { by: string; body: string; ago: number; at: string }[];
  /** Resolved against seeded ENGINE projects / SPECS documents at seed time; skipped if absent. */
  link?: { entityType: "project" | "requirement"; projectCode?: string; spec?: { docCode: string; blockTitleLike: string }; label: string };
};

export const SEED_ITEMS: SeedItem[] = [
  {
    key: "core-offline-orders",
    title: "Spike offline order sync for the TableTop v2 POS",
    description:
      "Prototype the tablet-side queue for orders taken while the server is unreachable: local order numbers, replay on reconnect, and a conflict list for voids. The acceptance criteria are on the offline-ordering user story in the TableTop v2 spec.",
    creator: "EMP-004",
    assignee: "EMP-002",
    priority: "high",
    status: "in_progress",
    due: 2,
    createdAgo: 6,
    startedAgo: 4,
    comments: [
      { by: "EMP-004", body: "Please check the 50-orders-in-60-seconds criterion on the story before you pick a queue format. Saffron House's Friday rush is the real test.", ago: 4, at: "11:20" },
      { by: "EMP-002", body: "IndexedDB queue and replay are working on staging. Void conflicts and server numbering are next; should be done Thursday.", ago: 1, at: "17:05" },
    ],
    link: { entityType: "requirement", spec: { docCode: "TABL", blockTitleLike: "internet drops" }, label: "Keep taking orders when the internet drops" },
  },
  {
    key: "android-crash",
    title: "Fix push notification crash on Android 15",
    description: "Crash in the notification channel setup on Pixel 8 / Android 15. Repro steps in the Atlas QA sheet, row 41.",
    creator: "EMP-004",
    assignee: "EMP-002",
    priority: "urgent",
    status: "todo",
    due: -2,
    createdAgo: 5,
  },
  {
    key: "webhook-retry",
    title: "Add retry with backoff to the carrier webhook consumer",
    creator: "EMP-004",
    assignee: "EMP-002",
    priority: "medium",
    status: "done",
    due: -1,
    createdAgo: 7,
    startedAgo: 3,
    completed: { ago: 1, at: "16:40" },
  },
  {
    key: "review-timeline-pr",
    title: "Review Ishita’s PR for the shipment timeline screen",
    creator: "EMP-002",
    assignee: "EMP-002",
    priority: "medium",
    status: "todo",
    due: 0,
    createdAgo: 1,
  },
  {
    key: "aws-voucher",
    title: "Book the AWS Solutions Architect exam with the training voucher",
    creator: "EMP-002",
    assignee: "EMP-002",
    priority: "low",
    status: "todo",
    due: 14,
    createdAgo: 3,
  },
  {
    key: "timeline-screen",
    title: "Implement the shipment timeline screen from the new designs",
    description: "Use Kavya’s Figma frames (v3). Empty and error states are in the second page.",
    creator: "EMP-004",
    assignee: "EMP-007",
    priority: "medium",
    status: "in_progress",
    due: 4,
    createdAgo: 5,
    startedAgo: 2,
  },
  {
    key: "login-a11y",
    title: "Fix focus order and contrast issues on the client login screen",
    creator: "EMP-004",
    assignee: "EMP-007",
    priority: "high",
    status: "done",
    due: 0,
    createdAgo: 4,
    startedAgo: 1,
    completed: { ago: 0, at: "13:15" },
  },
  {
    key: "payroll-export",
    title: "Move the Atlas invoice export job onto the queue worker",
    creator: "EMP-004",
    assignee: "EMP-008",
    priority: "medium",
    status: "blocked",
    due: -1,
    blockedReason: "Waiting on staging database credentials from Atlas IT",
    createdAgo: 6,
    startedAgo: 3,
    comments: [{ by: "EMP-008", body: "Pinged their IT lead again this morning; they promised credentials by Thursday.", ago: 0, at: "10:05" }],
  },
  {
    key: "nextjs-upgrade",
    title: "Upgrade Next.js to 16.4 across client repositories",
    description: "Three repos: atlas-dispatch, atlas-portal, company-site. Run the codemod, then the smoke tests.",
    creator: "EMP-004",
    team: "platform-engineering",
    priority: "low",
    status: "todo",
    due: 10,
    createdAgo: 2,
  },
  {
    key: "regression-pass",
    title: "Run the regression pass for Atlas v2.3 release",
    creator: "EMP-004",
    assignee: "EMP-010",
    priority: "high",
    status: "todo",
    due: 1,
    createdAgo: 3,
  },
  {
    key: "pg-backups",
    title: "Set up nightly Postgres backups for the Atlas staging cluster",
    creator: "EMP-004",
    assignee: "EMP-013",
    priority: "high",
    status: "done",
    due: 0,
    createdAgo: 5,
    startedAgo: 2,
    completed: { ago: 0, at: "12:30" },
  },
  {
    key: "lead-1on1",
    title: "Write up 1:1 notes for Ishita and Kunal",
    creator: "EMP-004",
    assignee: "EMP-004",
    priority: "medium",
    status: "todo",
    due: 0,
    createdAgo: 1,
  },
  {
    key: "checkout-mockups",
    title: "Checkout flow redesign: high-fidelity mockups",
    description: "Cover guest checkout, saved cards and the failed-payment state. Hand off to engineering by Friday.",
    creator: "EMP-006",
    assignee: "EMP-009",
    priority: "high",
    status: "in_progress",
    due: 3,
    createdAgo: 4,
    startedAgo: 2,
  },
  {
    key: "design-tokens",
    title: "Audit colour tokens against WCAG AA in the Atlas design system",
    creator: "EMP-006",
    team: "product-design",
    priority: "medium",
    status: "todo",
    due: 7,
    createdAgo: 2,
  },
  {
    key: "northfield-blueprint",
    title: "Draft the Build Blueprint for the Coral Key Marine discovery call",
    description: "Use the call transcript and the intake brief on the project. Flag anything that needs a client answer before we price tiers.",
    creator: "EMP-003",
    assignee: "EMP-011",
    priority: "high",
    status: "in_progress",
    due: 1,
    createdAgo: 3,
    startedAgo: 1,
    link: { entityType: "project", projectCode: "CKM-CREW", label: "Coral Key Marine · discovery" },
  },
  {
    key: "atlas-roadmap-deck",
    title: "Prepare the Atlas Q1 roadmap review deck",
    creator: "EMP-003",
    team: "atlas-pod",
    priority: "medium",
    status: "todo",
    due: 6,
    createdAgo: 1,
  },
  {
    key: "remittance-summary",
    title: "Send the November salary remittance summary",
    creator: "EMP-001",
    assignee: "EMP-003",
    priority: "high",
    status: "todo",
    due: 2,
    createdAgo: 2,
  },
  {
    key: "atlas-renewal",
    title: "Follow up with Atlas on renewal terms",
    creator: "EMP-012",
    assignee: "EMP-012",
    priority: "high",
    status: "todo",
    due: 1,
    createdAgo: 2,
  },
  {
    key: "onboarding-checklist",
    title: "Prepare laptop and accounts for the January hire",
    creator: "EMP-005",
    assignee: "EMP-005",
    priority: "medium",
    status: "in_progress",
    due: 5,
    createdAgo: 3,
    startedAgo: 1,
  },
];

type LinkTarget = { entityType: "project" | "requirement"; entityId: string; projectId: string | null; refKey: string | null };

/** Find the real ENGINE project / SPECS requirement a seeded link points at (null when not seeded). */
async function resolveLink(db: SeedContext["db"], link: NonNullable<SeedItem["link"]>): Promise<LinkTarget | null> {
  if (link.entityType === "project" && link.projectCode) {
    const r = await db.execute<{ id: string }>(sql`select id::text as id from projects where code = ${link.projectCode} limit 1`);
    const id = r.rows[0]?.id;
    return id ? { entityType: "project", entityId: id, projectId: id, refKey: null } : null;
  }
  if (link.entityType === "requirement" && link.spec) {
    const r = await db.execute<{ doc_id: string; project_id: string; body: { blocks?: { type?: string; title?: string; reqKey?: string | null }[] } }>(
      sql`select d.id::text as doc_id, d.project_id::text as project_id, dr.body from spec_documents d join spec_drafts dr on dr.document_id = d.id where d.doc_code = ${link.spec.docCode} order by d.created_at limit 1`,
    );
    const row = r.rows[0];
    if (!row) return null;
    const needle = link.spec.blockTitleLike.toLowerCase();
    const block = (row.body?.blocks ?? []).find((b) => (b.type === "user_story" || b.type === "requirement") && b.reqKey && (b.title ?? "").toLowerCase().includes(needle));
    if (!block?.reqKey) return null;
    return { entityType: "requirement", entityId: row.doc_id, projectId: row.project_id, refKey: block.reqKey };
  }
  return null;
}

export const seed: SeedModule | null = {
  name: "tasks",
  async run(ctx) {
    const { db } = ctx;
    const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from action_items`)).rows;
    if (n > 0) {
      ctx.log(`tasks: ${n} action items already present, skipping`);
      return;
    }
    const tz = SEED_TZ;
    const today = todayIn(tz, ctx.now);
    const at = (ago: number, time: string) => {
      const t = zonedInstant(addDaysToDate(today, -ago), time, tz);
      return t > ctx.now ? new Date(ctx.now.getTime() - 60_000) : t;
    };
    const emp = (code: string) => {
      const id = ctx.employeeIdByCode.get(code);
      if (!id) throw new Error(`seed: unknown employee ${code}`);
      return id;
    };
    let count = 0;
    for (const s of SEED_ITEMS) {
      const creatorId = emp(s.creator);
      const assigneeEmployeeId = s.assignee ? emp(s.assignee) : null;
      const assigneeTeamId = s.team ? (ctx.teamIdBySlug.get(s.team) ?? null) : null;
      if (!assigneeEmployeeId && !assigneeTeamId) continue;
      const createdAt = at(s.createdAgo, "10:00");
      const completedAt = s.completed ? at(s.completed.ago, s.completed.at) : null;
      const startedAt = s.startedAgo !== undefined ? at(s.startedAgo, "11:30") : null;
      const [item] = await db
        .insert(actionItems)
        .values({
          title: s.title,
          description: s.description ?? null,
          status: s.status,
          priority: s.priority,
          dueDate: s.due === null ? null : addDaysToDate(today, s.due),
          creatorId,
          assigneeEmployeeId,
          assigneeTeamId,
          isPersonal: !!assigneeEmployeeId && assigneeEmployeeId === creatorId && !assigneeTeamId,
          blockedReason: s.blockedReason ?? null,
          startedAt,
          completedAt,
          completedById: completedAt ? assigneeEmployeeId : null,
          createdAt,
          updatedAt: completedAt ?? startedAt ?? createdAt,
        })
        .returning({ id: actionItems.id });
      const events: (typeof actionItemEvents.$inferInsert)[] = [
        { itemId: item.id, actorId: creatorId, kind: "created", toStatus: "todo", meta: { assigneeEmployeeId, assigneeTeamId }, at: createdAt },
      ];
      if (startedAt && assigneeEmployeeId) {
        events.push({ itemId: item.id, actorId: assigneeEmployeeId, kind: "status_changed", fromStatus: "todo", toStatus: "in_progress", meta: {}, at: startedAt });
      }
      if (s.status === "blocked" && assigneeEmployeeId) {
        events.push({ itemId: item.id, actorId: assigneeEmployeeId, kind: "status_changed", fromStatus: "in_progress", toStatus: "blocked", meta: { hasReason: true }, at: at(2, "15:10") });
      }
      if (completedAt && assigneeEmployeeId) {
        events.push({ itemId: item.id, actorId: assigneeEmployeeId, kind: "status_changed", fromStatus: startedAt ? "in_progress" : "todo", toStatus: "done", meta: {}, at: completedAt });
      }
      for (const c of s.comments ?? []) {
        const when = at(c.ago, c.at);
        const [row] = await db.insert(actionItemComments).values({ itemId: item.id, authorId: emp(c.by), body: c.body, createdAt: when }).returning({ id: actionItemComments.id });
        events.push({ itemId: item.id, actorId: emp(c.by), kind: "commented", meta: { commentId: row.id }, at: when });
      }
      const target = s.link ? await resolveLink(db, s.link) : null;
      if (s.link && target) {
        await db.insert(actionItemLinks).values({
          itemId: item.id,
          entityType: target.entityType,
          entityId: target.entityId,
          projectId: target.projectId,
          refKey: target.refKey,
          label: s.link.label,
          createdById: creatorId,
          createdAt,
        });
        events.push({ itemId: item.id, actorId: creatorId, kind: "linked", meta: { entityType: target.entityType, entityId: target.entityId }, at: createdAt });
      }
      await db.insert(actionItemEvents).values(events);
      count++;
    }
    ctx.log(`tasks: ${count} action items`);
  },
};
