import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { SeedContext, SeedModule } from "@/platform/seed-types";
import { addDaysToDate, todayIn, zonedInstant } from "@/platform/time";
import { employees, teamMemberships } from "@/modules/org/schema";
import { projectMembers, projects } from "@/modules/clients/schema";
import { actionItems } from "@/modules/tasks/schema";
import { notifications } from "@/platform/notifications/schema";
import { dmKeyFor } from "./policy";
import { chatChannelMembers, chatChannels, chatMessages, chatReactions, type ChatChannelKind } from "./schema";

/** Sample data: the demo team works in this zone (an example, not a default). */
const SEED_TZ = "Asia/Kolkata";

/**
 * Module "chat" idempotent seed: realistic conversations in two client projects, the
 * engineering and Atlas pod team channels, two action-item threads and two DMs. Work names
 * only (mentions are `{EMP-xxx}` placeholders resolved to `<@id>` tokens). Everyone has read
 * everything except Arjun Mehta (EMP-002), who has a few unread messages and one unread mention,
 * so the badge, "jump to unread" and the mention notification are visible on first sign-in.
 * Skips entirely when any chat message already exists.
 */
type SeedMsg = { by: string; ago: number; at: string; body: string; react?: [string, string[]][] };
type SeedThread = {
  kind: ChatChannelKind;
  /** project code, team slug, task title, or "EMP-a|EMP-b" for a DM. */
  subject: string;
  /** How many of the last messages EMP-002 has not read. */
  arjunUnread?: number;
  messages: SeedMsg[];
};

export const SEED_THREADS: SeedThread[] = [
  {
    kind: "project",
    subject: "SH-TABL",
    arjunUnread: 0,
    messages: [
      { by: "EMP-003", ago: 4, at: "10:05", body: "Morning all. Imran confirmed the Riverside branch goes first for the TableTop v2 pilot. Kitchen display and POS are the must-haves; inventory can follow in phase two." },
      { by: "EMP-011", ago: 4, at: "10:22", body: "Noted. I updated the open questions in the spec: we still need their Foodpanda merchant ID and how they handle split bills today." },
      { by: "EMP-004", ago: 4, at: "11:40", body: "{EMP-008} can you look at the Foodpanda order API before Thursday? We need to know if it pushes webhooks or if we have to poll.", react: [["👍", ["EMP-008"]]] },
      { by: "EMP-008", ago: 3, at: "15:12", body: "Checked the docs. They push webhooks for **new** and **cancelled** orders, but status updates are poll-only (every 60 s is the documented limit).\n\n- Webhook: order.created, order.cancelled\n- Poll: GET /orders/{id}/status" },
      { by: "EMP-003", ago: 3, at: "15:30", body: "Good find. Diya, please add that as an assumption on the integration requirement so it shows up in the proposal.", react: [["✅", ["EMP-011"]]] },
      { by: "EMP-011", ago: 2, at: "12:08", body: "Done, it is on REQ-INT-04 now. Also added the split-bill flow from the call notes: they split by item, never by amount." },
      { by: "EMP-007", ago: 1, at: "11:20", body: "Hi all, I am joining for the kitchen display screens. {EMP-004} I will start from the Atlas v3 tokens unless you say otherwise.", react: [["👍", ["EMP-004"]]] },
      { by: "EMP-010", ago: 1, at: "14:05", body: "I will write the test plan for split bills and the Foodpanda import once REQ-INT-04 is final." },
      { by: "EMP-004", ago: 1, at: "17:45", body: "Offline ordering spike is going well on staging, see the thread on the action item for details. Demo on Friday?", react: [["🎉", ["EMP-003", "EMP-011"]]] },
    ],
  },
  {
    kind: "project",
    subject: "HVI-LEADS",
    arjunUnread: 2,
    messages: [
      { by: "EMP-003", ago: 5, at: "09:30", body: "Kickoff notes from the Harborview call are in Sources. Luis wants leads routed by state licence within 2 minutes of the form submit." },
      { by: "EMP-002", ago: 5, at: "11:15", body: "I can take the routing rules. Do we know which CRM fields hold the licence states? If it is a free-text field we will need a cleanup step." },
      { by: "EMP-011", ago: 4, at: "14:02", body: "It is a multi-select in their CRM, so we are fine. I attached the field export to the project sources." },
      { by: "EMP-004", ago: 1, at: "16:20", body: "Reminder that the spec review is on Thursday at 4 pm IST / 5:30 am EST (winter). Please leave comments on the requirements before then." },
      { by: "EMP-003", ago: 0, at: "10:10", body: "{EMP-002} could you sanity-check the round-robin fallback in the routing requirement? Luis asked what happens when no agent in a state is available." },
    ],
  },
  {
    kind: "team",
    subject: "platform-engineering",
    arjunUnread: 3,
    messages: [
      { by: "EMP-004", ago: 6, at: "09:15", body: "Weekly reminder: please keep your action items current before the Friday sync. Blocked items need a reason so I can unblock them." },
      { by: "EMP-013", ago: 3, at: "18:40", body: "Heads up: staging Postgres gets a minor version upgrade tonight at 11 pm IST. Expect about 5 minutes of downtime.", react: [["👀", ["EMP-002", "EMP-008"]]] },
      { by: "EMP-010", ago: 2, at: "13:05", body: "Regression pass for Atlas v2.3 is at 80%. Two failures so far, both on the shipment timeline. Logged them on the action item." },
      { by: "EMP-007", ago: 1, at: "11:30", body: "Thanks Kunal, both are on my side. Fix is in review: https://git.example.com/example-co/atlas-web/pull/412" },
      { by: "EMP-008", ago: 0, at: "09:50", body: "Is anyone else seeing slow CI on the `atlas-api` repo? Builds are taking 14 minutes instead of 6." },
      { by: "EMP-013", ago: 0, at: "10:20", body: "Yes, the runner cache was evicted after the upgrade. Warming it now, should be back to normal within the hour." },
      { by: "EMP-004", ago: 0, at: "10:35", body: "Thanks Aditya. {EMP-002} can you pair with Dev on the cache keys afterwards so this does not happen on the next upgrade?" },
    ],
  },
  {
    kind: "team",
    subject: "atlas-pod",
    arjunUnread: 0,
    messages: [
      { by: "EMP-012", ago: 3, at: "09:00", body: "Atlas asked for a status update before their Monday ops meeting. I will send it Friday afternoon EST; please flag anything risky by then." },
      { by: "EMP-009", ago: 2, at: "16:10", body: "Checkout mockups v3 are ready for review. Main change: delivery slots moved above the payment step, as their customers asked." },
      { by: "EMP-002", ago: 2, at: "17:25", body: "Looks great. One question: does the slot picker need to handle same-day cut-off times? Their warehouse stops at 3 pm.", react: [["👍", ["EMP-009"]]] },
      { by: "EMP-009", ago: 1, at: "10:05", body: "Yes, I added a cut-off state. Slots after 3 pm show as next day with a short note." },
    ],
  },
  {
    kind: "task",
    subject: "Spike offline order sync for the TableTop v2 POS",
    arjunUnread: 0,
    messages: [
      { by: "EMP-004", ago: 4, at: "11:25", body: "Starting point: the acceptance criteria on the offline-ordering story. 50 orders in 60 seconds with the network unplugged is the bar." },
      { by: "EMP-002", ago: 2, at: "18:10", body: "IndexedDB queue works and replays in order. Local order numbers use a branch prefix plus a counter, e.g. `GUL-0042`, and the server keeps them." },
      { by: "EMP-004", ago: 2, at: "18:32", body: "Nice. What happens to a void that was made offline for an order the server already closed?" },
      { by: "EMP-002", ago: 1, at: "16:55", body: "It lands in a conflict list for the branch manager instead of being applied silently. Screenshot of the list is on staging; I will record a short demo for Friday.", react: [["🔥", ["EMP-004"]]] },
    ],
  },
  {
    kind: "task",
    subject: "Fix push notification crash on Android 15",
    arjunUnread: 1,
    messages: [
      { by: "EMP-004", ago: 4, at: "12:30", body: "Kunal reproduces it every time on a Pixel 8 with Android 15 after a fresh install. The crash log points at the notification channel being created before the permission prompt." },
      { by: "EMP-002", ago: 3, at: "10:15", body: "Thanks, I can see it. Moving channel creation after the permission result should fix it; I will also guard the old code path for Android 12 and below." },
      { by: "EMP-004", ago: 0, at: "09:40", body: "This is now two days overdue and Atlas mentioned it on their call. Can it go into today's build?" },
    ],
  },
  {
    kind: "dm",
    subject: "EMP-004|EMP-002",
    arjunUnread: 1,
    messages: [
      { by: "EMP-004", ago: 1, at: "18:05", body: "Thanks for the offline sync write-up, it made the client call much easier." },
      { by: "EMP-002", ago: 1, at: "18:12", body: "Happy to help. I will tidy the conflict list UI before the demo." },
      { by: "EMP-004", ago: 0, at: "11:02", body: "Quick one: can you join the Saffron House demo on Friday at 3 pm IST? 20 minutes, mostly the offline part." },
    ],
  },
  {
    kind: "dm",
    subject: "EMP-007|EMP-002",
    arjunUnread: 0,
    messages: [
      { by: "EMP-007", ago: 2, at: "15:40", body: "Could you review my timeline PR when you have a moment? It is small, mostly the empty and error states." },
      { by: "EMP-002", ago: 2, at: "16:05", body: "Sure, I will look this evening. Ping me if it is blocking the release.", react: [["🙏", ["EMP-007"]]] },
    ],
  },
];

export const seed: SeedModule = {
  name: "chat",
  async run(ctx: SeedContext) {
    const { db, employeeIdByCode, teamIdBySlug, now, log } = ctx;
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(chatMessages);
    if (n > 0) {
      log("chat: messages exist, skipping");
      return;
    }
    const id = (code: string) => employeeIdByCode.get(code);
    const arjun = id("EMP-002");
    const today = todayIn(SEED_TZ, now);
    let futureShift = 0;
    const when = (ago: number, at: string) => {
      const t = zonedInstant(addDaysToDate(today, -ago), at, SEED_TZ);
      if (t.getTime() < now.getTime() - 60_000) return t;
      futureShift += 1;
      return new Date(now.getTime() - (40 - futureShift) * 3 * 60_000);
    };
    const body = (raw: string) => raw.replace(/\{(EMP-\d{3})\}/g, (_m, code: string) => (id(code) ? `<@${id(code)}>` : "@colleague"));
    const mentionIds = (raw: string) => [...raw.matchAll(/\{(EMP-\d{3})\}/g)].map((m) => id(m[1])).filter((x): x is string => Boolean(x));

    let threads = 0;
    let messages = 0;
    for (const th of SEED_THREADS) {
      let audience: string[] = [];
      let values: Partial<typeof chatChannels.$inferInsert> = {};
      if (th.kind === "project") {
        const [p] = await db.select({ id: projects.id, ownerId: projects.ownerId }).from(projects).where(eq(projects.code, th.subject)).limit(1);
        if (!p) continue;
        const ms = await db.select({ id: projectMembers.employeeId }).from(projectMembers).where(eq(projectMembers.projectId, p.id));
        audience = [p.ownerId, ...ms.map((m) => m.id)];
        values = { kind: "project", projectId: p.id };
      } else if (th.kind === "team") {
        const teamId = teamIdBySlug.get(th.subject);
        if (!teamId) continue;
        const ms = await db.select({ id: teamMemberships.employeeId }).from(teamMemberships).where(and(eq(teamMemberships.teamId, teamId), isNull(teamMemberships.leftAt)));
        audience = ms.map((m) => m.id);
        values = { kind: "team", teamId };
      } else if (th.kind === "task") {
        const [i] = await db
          .select({ id: actionItems.id, creatorId: actionItems.creatorId, assignee: actionItems.assigneeEmployeeId })
          .from(actionItems)
          .where(and(eq(actionItems.title, th.subject), isNull(actionItems.deletedAt)))
          .limit(1);
        if (!i) continue;
        audience = [i.creatorId, ...(i.assignee ? [i.assignee] : [])];
        values = { kind: "task", taskId: i.id };
      } else {
        const [a, b] = th.subject.split("|").map(id);
        if (!a || !b) continue;
        audience = [a, b];
        values = { kind: "dm", dmKey: dmKeyFor(a, b) };
      }
      // Authors must be able to read the channel they write in.
      const authors = th.messages.map((m) => id(m.by)).filter((x): x is string => Boolean(x));
      if (authors.some((a) => !audience.includes(a))) {
        log(`chat: skipped "${th.subject}" (an author is not in its audience)`);
        continue;
      }
      const times = th.messages.map((m) => when(m.ago, m.at));
      const [ch] = await db
        .insert(chatChannels)
        .values({ ...(values as typeof chatChannels.$inferInsert), createdBy: authors[0], createdAt: new Date(times[0].getTime() - 3_600_000), lastMessageAt: times[times.length - 1] })
        .onConflictDoNothing()
        .returning({ id: chatChannels.id });
      if (!ch) continue;
      threads++;
      const inserted: { id: string; at: Date }[] = [];
      for (const [k, m] of th.messages.entries()) {
        const [row] = await db
          .insert(chatMessages)
          .values({ channelId: ch.id, authorId: id(m.by)!, body: body(m.body), mentions: mentionIds(m.body), createdAt: times[k] })
          .returning({ id: chatMessages.id });
        inserted.push({ id: row.id, at: times[k] });
        messages++;
        for (const [emoji, by] of m.react ?? []) {
          const people = by.map(id).filter((x): x is string => Boolean(x) && audience.includes(x!));
          if (people.length) await db.insert(chatReactions).values(people.map((employeeId) => ({ messageId: row.id, employeeId, emoji, createdAt: new Date(times[k].getTime() + 120_000) }))).onConflictDoNothing();
        }
      }
      const unread = th.arjunUnread ?? 0;
      const arjunReadAt = unread > 0 && inserted.length > unread ? new Date(inserted[inserted.length - unread - 1].at.getTime() + 1000) : unread > 0 ? new Date(inserted[0].at.getTime() - 1000) : now;
      const people = [...new Set(audience)];
      const active = people.length ? await db.select({ id: employees.id }).from(employees).where(and(inArray(employees.id, people), eq(employees.status, "active"))) : [];
      await db
        .insert(chatChannelMembers)
        .values(
          active.map((p) => ({
            channelId: ch.id,
            employeeId: p.id,
            role: th.kind === "dm" ? ("participant" as const) : th.kind === "task" && p.id === arjun ? ("watcher" as const) : ("reader" as const),
            lastReadAt: p.id === arjun ? arjunReadAt : now,
            joinedAt: new Date(times[0].getTime() - 3_600_000),
          })),
        )
        .onConflictDoNothing();

      // One unread mention notification for Arjun, as the worker would have created it.
      if (arjun && unread > 0) {
        const tail = th.messages.slice(-unread);
        const mi = tail.findIndex((m) => mentionIds(m.body).includes(arjun));
        if (mi >= 0) {
          const m = tail[mi];
          const msg = inserted[inserted.length - unread + mi];
          const [author] = await db.select({ name: employees.displayName }).from(employees).where(eq(employees.id, id(m.by)!)).limit(1);
          const title = th.kind === "team" ? th.subject.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : th.subject;
          await db
            .insert(notifications)
            .values({
              recipientId: arjun,
              type: "chat.mentioned",
              category: "mentions",
              title: `${author?.name ?? "A colleague"} mentioned you in ${th.kind === "project" ? `the ${title} project` : title}`,
              body: m.body.replace(/\{(EMP-\d{3})\}/g, "@Arjun Mehta").slice(0, 140),
              href: `/chat?c=id:${ch.id}&m=${msg.id}`,
              entityType: "chat_message",
              entityId: msg.id,
              actorId: id(m.by)!,
              dedupeKey: `chat.mention:${msg.id}`,
              emailStatus: "skipped",
              createdAt: msg.at,
            })
            .onConflictDoNothing();
        }
      }
    }
    log(`chat: ${threads} conversations, ${messages} messages`);
  },
};
