/**
 * Team chat integration tests (real Postgres on 5433, throwaway database): the authorization
 * matrix per channel type (policy AND its SQL twin), realtime fan-out, mention notifications,
 * attachment access control, moderation audit, and the legal-name rule (BUILD-CONTRACT §9).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { Client } from "pg";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../../../tests/helpers/fixtures";
import { expectNoLegalNameLeak, LEGAL_NAME_CANARY, makeCanaryEmployee } from "../../../tests/helpers/legal-name-canary";
import type * as ChatSvc from "@/modules/chat/service";
import type { Actor } from "@/platform/authz/actor";
import type { ChannelDetail } from "@/modules/chat/service";

let t: TestDb;
let chat: typeof ChatSvc;
let lead: Actor; // team lead, creates the task
let alice: Actor; // project member, task assignee, team member
let bob: Actor; // team member only
let casey: Actor; // canary: project member + team member, legal name must never leak
let manager: Actor; // projects.manage; project owner
let outsider: Actor;
let viewer: Actor; // read-only "view as" copy of alice

let projectId: string;
let taskId: string;
let teamId: string;
let ch: { project: ChannelDetail; task: ChannelDetail; team: ChannelDetail; dm: ChannelDetail };

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.STORAGE_LOCAL_DIR = `.data/test-storage/${t.name}`;
  chat = await import("@/modules/chat/service");
  const { db } = await import("@/platform/db/client");
  const { clients, projects, projectMembers } = await import("@/modules/clients/schema");
  const { actionItems } = await import("@/modules/tasks/schema");

  const l = await makeEmployee({ role: "team_lead", name: "Lena Lead" });
  const a = await makeEmployee({ name: "Alice Ahmed", managerId: l.id });
  const b = await makeEmployee({ name: "Tobias Baig" });
  const c = await makeCanaryEmployee();
  const m = await makeEmployee({ role: "manager", name: "Maya Manager" });
  const o = await makeEmployee({ name: "Lucas Other" });
  const team = await makeTeam("Delivery", [{ employeeId: l.id, lead: true }, { employeeId: a.id }, { employeeId: b.id }, { employeeId: c.id }]);
  await makeTeam("Elsewhere", [{ employeeId: o.id }]);
  teamId = team.id;

  const [client] = await db.insert(clients).values({ name: `Saffron ${t.name}` }).returning();
  const [project] = await db.insert(projects).values({ clientId: client.id, name: "TableTop v2", code: `TABL-${t.name}`, type: "new_build", ownerId: m.id }).returning();
  projectId = project.id;
  await db.insert(projectMembers).values([
    { projectId, employeeId: m.id, role: "owner" },
    { projectId, employeeId: a.id, role: "member" },
    { projectId, employeeId: c.id, role: "member" },
  ]);
  const [item] = await db.insert(actionItems).values({ title: "Spike offline sync", creatorId: l.id, assigneeEmployeeId: a.id }).returning();
  taskId = item.id;

  [lead, alice, bob, casey, manager, outsider] = await Promise.all([actorFor(l.id), actorFor(a.id), actorFor(b.id), actorFor(c.id), actorFor(m.id), actorFor(o.id)]);
  viewer = { ...alice, readOnly: true };

  ch = {
    project: await chat.openChannel(alice, { kind: "project", id: projectId }),
    task: await chat.openChannel(lead, { kind: "task", id: taskId }),
    team: await chat.openChannel(bob, { kind: "team", id: teamId }),
    dm: await chat.openChannel(alice, { kind: "dm", id: bob.employeeId }),
  };
});

afterAll(async () => {
  await t?.drop();
});

describe("authorization matrix per channel type (CHAT-01..03)", () => {
  const matrix: [keyof typeof ch, Record<string, boolean>][] = [
    ["project", { lead: false, alice: true, bob: false, casey: true, manager: true, outsider: false }],
    ["task", { lead: true, alice: true, bob: false, casey: false, manager: true, outsider: false }],
    ["team", { lead: true, alice: true, bob: true, casey: true, manager: false, outsider: false }],
    ["dm", { lead: false, alice: true, bob: true, casey: false, manager: false, outsider: false }],
  ];
  const who = () => ({ lead, alice, bob, casey, manager, outsider });

  for (const [kind, expected] of matrix) {
    it(`${kind}: read, post and list follow the subject, and the SQL twin agrees`, async () => {
      const channel = ch[kind];
      await chat.postMessage(kind === "task" ? lead : alice, { channelId: channel.id, body: `hello ${kind} zebra-${kind}` });
      for (const [name, actor] of Object.entries(who())) {
        const allowed = expected[name];
        const read = await failure(chat.listMessages(actor, channel.id));
        expect(read === "no error", `${name} read ${kind}`).toBe(allowed);
        if (!allowed) {
          expect(read).toMatch(/NOT_FOUND/);
          expect(await failure(chat.postMessage(actor, { channelId: channel.id, body: "sneaky" }))).toMatch(/NOT_FOUND/);
          expect(await failure(chat.getChannel(actor, channel.id))).toMatch(/NOT_FOUND/);
        }
        // SQL twin (search) returns the message exactly when the policy allows.
        const hits = await chat.searchMessages(actor, `zebra-${kind}`);
        expect(hits.some((h) => h.channel.id === channel.id), `${name} search ${kind}`).toBe(allowed);
      }
    });
  }

  it("opening by subject never leaks existence and DMs need an active colleague", async () => {
    expect(await failure(chat.openChannel(bob, { kind: "project", id: projectId }))).toMatch(/NOT_FOUND/);
    expect(await failure(chat.openChannel(outsider, { kind: "team", id: teamId }))).toMatch(/NOT_FOUND/);
    expect(await failure(chat.openChannel(alice, { kind: "dm", id: alice.employeeId }))).toMatch(/Pick a colleague/);
    const again = await chat.openChannel(bob, { kind: "dm", id: alice.employeeId });
    expect(again.id).toBe(ch.dm.id);
  });

  it("lists each person's conversations with unread counts", async () => {
    const list = await chat.listChannels(casey);
    expect(list.projects.map((p) => p.id)).toContain(ch.project.id);
    expect(list.teams.map((p) => p.id)).toContain(ch.team.id);
    expect(list.dms).toHaveLength(0);
    expect(list.projects.find((p) => p.id === ch.project.id)!.unread).toBeGreaterThan(0);
    await chat.markChannelRead(casey, ch.project.id);
    expect((await chat.listChannels(casey)).projects.find((p) => p.id === ch.project.id)!.unread).toBe(0);
    // Muted conversations stay out of the total.
    const before = await chat.unreadTotal(casey);
    await chat.setMuted(casey, ch.team.id, true);
    expect(await chat.unreadTotal(casey)).toBeLessThanOrEqual(before);
    await chat.setMuted(casey, ch.team.id, false);
  });

  it("view-as is read-only: it can read but never posts, reacts or moves the read position", async () => {
    expect(await failure(chat.listMessages(viewer, ch.project.id))).toBe("no error");
    expect(await failure(chat.postMessage(viewer, { channelId: ch.project.id, body: "x" }))).toMatch(/READ_ONLY|view/i);
    const before = (await chat.getChannel(alice, ch.project.id)).lastReadAt;
    await chat.markChannelRead(viewer, ch.project.id);
    expect((await chat.getChannel(alice, ch.project.id)).lastReadAt).toBe(before);
  });
});

describe("own edits and moderation (CHAT-06, audited)", () => {
  it("authors edit and delete their own; others cannot", async () => {
    const m = await chat.postMessage(alice, { channelId: ch.team.id, body: "first draft" });
    expect(await failure(chat.editMessage(bob, { messageId: m.id, body: "hijack" }))).toMatch(/FORBIDDEN/);
    const edited = await chat.editMessage(alice, { messageId: m.id, body: "final" });
    expect(edited.body).toBe("final");
    expect(edited.editedAt).not.toBeNull();
    expect(await failure(chat.deleteMessage(bob, m.id))).toMatch(/FORBIDDEN/);
    await chat.deleteMessage(alice, m.id);
    const gone = await chat.getMessage(bob, m.id);
    expect(gone.deleted).toBe(true);
    expect(gone.body).toBe("");
  });

  it("managers of a channel can remove others' messages, and it is audited", async () => {
    const { db } = await import("@/platform/db/client");
    const { auditLog } = await import("@/platform/audit/schema");
    const teamMsg = await chat.postMessage(bob, { channelId: ch.team.id, body: "off-topic" });
    await chat.deleteMessage(lead, teamMsg.id); // team lead moderates the team channel
    const projMsg = await chat.postMessage(alice, { channelId: ch.project.id, body: "wrong project" });
    await chat.deleteMessage(manager, projMsg.id); // project owner / projects.manage
    const rows = await db.select().from(auditLog).where(eq(auditLog.action, "chat.message.moderate_delete"));
    expect(rows.map((r) => r.entityId)).toEqual(expect.arrayContaining([teamMsg.id, projMsg.id]));
    // Nobody moderates a DM.
    const dmMsg = await chat.postMessage(alice, { channelId: ch.dm.id, body: "private" });
    expect(await failure(chat.deleteMessage(bob, dmMsg.id))).toMatch(/FORBIDDEN/);
  });

  it("reactions toggle and reject non-emoji", async () => {
    const m = await chat.postMessage(alice, { channelId: ch.team.id, body: "ship it" });
    expect((await chat.toggleReaction(bob, { messageId: m.id, emoji: "👍" })).added).toBe(true);
    expect((await chat.getMessage(alice, m.id)).reactions).toEqual([expect.objectContaining({ emoji: "👍", count: 1, mine: false })]);
    expect((await chat.toggleReaction(bob, { messageId: m.id, emoji: "👍" })).added).toBe(false);
    expect(await failure(chat.toggleReaction(bob, { messageId: m.id, emoji: "<b>" }))).toMatch(/emoji/);
    expect(await failure(chat.toggleReaction(outsider, { messageId: m.id, emoji: "👍" }))).toMatch(/NOT_FOUND/);
  });
});

describe("realtime fan-out (CHAT-04)", () => {
  it("publishes ids-only events to each member's chat channel, typing included", async () => {
    const listener = new Client({ connectionString: t.url });
    await listener.connect();
    const got: { channel: string; data: Record<string, unknown> }[] = [];
    listener.on("notification", (n) => n.payload && got.push(JSON.parse(n.payload)));
    await listener.query("LISTEN kw_realtime");
    const m = await chat.postMessage(alice, { channelId: ch.team.id, body: "realtime check" });
    await chat.sendTyping(casey, ch.team.id);
    // NOTIFY is delivered after commit; under a loaded suite it can take a moment.
    for (let i = 0; i < 50; i++) {
      const msgs = got.filter((g) => g.data.type === "chat.message" && g.data.messageId === m.id).length;
      if (msgs >= 4 && got.some((g) => g.data.type === "chat.typing")) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await listener.end();

    const msgEvents = got.filter((g) => g.data.type === "chat.message" && g.data.messageId === m.id);
    const recipients = msgEvents.map((g) => g.channel).sort();
    expect(recipients).toEqual([lead, alice, bob, casey].map((a) => `chat:${a.employeeId}`).sort());
    expect(recipients).not.toContain(`chat:${outsider.employeeId}`);
    expect(Object.keys(msgEvents[0].data).sort()).toEqual(["authorId", "channelId", "messageId", "type"]);
    expect(JSON.stringify(msgEvents)).not.toContain("realtime check");

    const typing = got.filter((g) => g.data.type === "chat.typing");
    expect(typing.map((g) => g.channel)).not.toContain(`chat:${casey.employeeId}`);
    expect(typing[0]?.data.name).toBe(LEGAL_NAME_CANARY.workName);
    expectNoLegalNameLeak(got, "realtime payloads");
  });
});

describe("mentions notify (CHAT-05)", () => {
  it("keeps only mentions of people who can read the channel and notifies them in-app", async () => {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const { outbox } = await import("@/platform/outbox/schema");
    const m = await chat.postMessage(alice, { channelId: ch.project.id, body: `<@${casey.employeeId}> and <@${bob.employeeId}> please review` });
    expect(m.mentions[casey.employeeId]).toBe(LEGAL_NAME_CANARY.workName);
    const { chatMessages } = await import("@/modules/chat/schema");
    const [row] = await db.select({ mentions: chatMessages.mentions }).from(chatMessages).where(eq(chatMessages.id, m.id));
    expect(row.mentions).toEqual([casey.employeeId]); // bob cannot read the project channel
    const events = await db.select().from(outbox).where(eq(outbox.name, "chat.message.posted"));
    expect(events.some((e) => (e.payload as { messageId: string }).messageId === m.id)).toBe(true);

    expect(await chat.deliverMessageNotifications(m.id, [casey.employeeId, bob.employeeId])).toBe(1);
    const toCasey = await db.select().from(notifications).where(and(eq(notifications.recipientId, casey.employeeId), eq(notifications.type, "chat.mentioned")));
    expect(toCasey).toHaveLength(1);
    expect(toCasey[0].title).toBe("Alice Ahmed mentioned you in TableTop v2");
    expect(toCasey[0].href).toContain(m.id);
    expect(await db.select().from(notifications).where(and(eq(notifications.recipientId, bob.employeeId), eq(notifications.type, "chat.mentioned")))).toHaveLength(0);
    // Idempotent per message (dedupe key).
    expect(await chat.deliverMessageNotifications(m.id, [casey.employeeId])).toBe(0);
  });

  it("notifies the other party of a DM, without legal names", async () => {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const dm = await chat.openChannel(casey, { kind: "dm", id: alice.employeeId });
    const m = await chat.postMessage(casey, { channelId: dm.id, body: "quick question about the demo" });
    expect(await chat.deliverMessageNotifications(m.id, [])).toBe(1);
    const [n] = await db.select().from(notifications).where(and(eq(notifications.recipientId, alice.employeeId), eq(notifications.type, "chat.direct")));
    expect(n.title).toBe(`New message from ${LEGAL_NAME_CANARY.workName}`);
    expectNoLegalNameLeak(n, "DM notification");
  });
});

describe("attachments through the storage port (CHAT-06)", () => {
  it("are private to the uploader until sent, then to the channel's readers, and die with the message", async () => {
    const { canReadFile, createFileUrl, getFileRow } = await import("@/platform/storage");
    const att = await chat.uploadAttachment(alice, ch.project.id, { filename: "mockup.png", body: PNG });
    expect(att.isImage).toBe(true);
    const fileRow = (await getFileRow(att.id))!;
    expect(await canReadFile(alice, fileRow)).toBe(true);
    expect(await canReadFile(casey, fileRow)).toBe(false); // not sent yet
    // Someone else cannot send another person's upload.
    expect(await failure(chat.postMessage(casey, { channelId: ch.project.id, body: "mine now", attachmentIds: [att.id] }))).toMatch(/no longer available/);
    // Nor attach it in a different channel.
    expect(await failure(chat.postMessage(alice, { channelId: ch.team.id, body: "moved", attachmentIds: [att.id] }))).toMatch(/no longer available/);
    const m = await chat.postMessage(alice, { channelId: ch.project.id, body: "", attachmentIds: [att.id] });
    expect(m.attachments.map((a) => a.id)).toEqual([att.id]);
    expect(await canReadFile(casey, fileRow)).toBe(true);
    expect(await canReadFile(bob, fileRow)).toBe(false);
    expect(await canReadFile(outsider, fileRow)).toBe(false);
    expect(await chat.attachmentUrl(casey, att.id, true)).toMatch(/^\/api\/files\/.+d=inline/);
    expect(await failure(createFileUrl(bob, att.id))).toMatch(/FORBIDDEN/);
    // Uploading into a channel you cannot read is refused; so are disallowed types.
    expect(await failure(chat.uploadAttachment(bob, ch.project.id, { filename: "x.png", body: PNG }))).toMatch(/NOT_FOUND/);
    expect(await failure(chat.uploadAttachment(alice, ch.project.id, { filename: "x.html", body: Buffer.from("<html><script>alert(1)</script>") }))).toMatch(/not allowed/);
    await chat.deleteMessage(alice, m.id);
    expect(await canReadFile(casey, fileRow)).toBe(false);
  });
});

describe("work names only (CHAT-08, BUILD-CONTRACT §9)", () => {
  it("never puts the legal name in channels, messages, search or lists", async () => {
    await chat.postMessage(casey, { channelId: ch.project.id, body: `notes from ${LEGAL_NAME_CANARY.workName} on the walkthrough` });
    const outputs = await Promise.all([
      chat.getChannel(alice, ch.project.id),
      chat.listMessages(alice, ch.project.id),
      chat.searchMessages(alice, "walkthrough"),
      chat.listChannels(alice),
      chat.getChannel(alice, ch.team.id),
      chat.listChannels(casey),
    ]);
    for (const [i, o] of outputs.entries()) expectNoLegalNameLeak(o, `chat output #${i}`);
    expect(JSON.stringify(outputs[1])).toContain(LEGAL_NAME_CANARY.workName);
    // Searching by legal name finds nothing (bodies hold mention tokens and work names only).
    expect(await chat.searchMessages(alice, LEGAL_NAME_CANARY.lastName)).toHaveLength(0);
  });
});
