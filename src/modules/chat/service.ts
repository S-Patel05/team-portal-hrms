import "server-only";
/**
 * Team chat service (CHAT-01..08). Actor-first: every exported function takes the actor
 * first and authorizes against the channel's SUBJECT (project, action item, team, DM) via
 * `policy.ts`; list and search queries use `readableChannelsWhere`, the SQL twin.
 *
 * Names: only `employees.display_name` (the work name, BUILD-CONTRACT §9) ever leaves this
 * file. Realtime payloads carry ids and event types (typing also carries the work name).
 */
import { and, asc, desc, eq, exists, gt, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, can } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { publishEvent } from "@/platform/outbox";
import { channels as rt, publish } from "@/platform/realtime/publish";
import { createFileUrl, deleteFile, storeFile, type FileRow } from "@/platform/storage";
import { DOCUMENT_TYPES, IMAGE_TYPES } from "@/platform/storage/sniff";
import { files } from "@/platform/storage/schema";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import { clients, projectMembers, projects } from "@/modules/clients/schema";
import { actionItems } from "@/modules/tasks/schema";
import { visibleTo as tasksVisibleTo } from "@/modules/tasks/service";
import { canModerateChannel, canPostInChannel, canReadChannel, dmKeyFor, formatChannelRef, type ChannelFacts, type ChannelRef } from "./policy";
import { isValidReaction, MAX_MESSAGE_LENGTH, parseMentionIds, plainPreview } from "./format";
import { chatAttachments, chatChannelMembers, chatChannels, chatMessages, chatReactions, type ChatChannelKind, type ChatChannelRow } from "./schema";

import { CHAT_ATTACHMENT_KIND, CHAT_POSTED_TOPIC, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_MESSAGE } from "./constants";

export { CHAT_ATTACHMENT_KIND, CHAT_POSTED_TOPIC };
const NONE = "00000000-0000-0000-0000-000000000000";
const ids = (xs: readonly string[]) => (xs.length ? [...xs] : [NONE]);
const avatar = (photo: string | null) => (photo ? `/api/files/${photo}/avatar` : null);
export const ATTACHMENT_TYPES = [...new Set([...IMAGE_TYPES, ...DOCUMENT_TYPES])];

// ------------------------------------------------------------------ DTOs

export interface ChatPerson {
  id: string;
  name: string;
  image: string | null;
}

export interface ChannelSummary {
  id: string | null;
  ref: string;
  kind: ChatChannelKind;
  title: string;
  subtitle: string | null;
  unread: number;
  muted: boolean;
  lastMessageAt: string | null;
}

export interface ChannelList {
  projects: ChannelSummary[];
  teams: ChannelSummary[];
  tasks: ChannelSummary[];
  dms: ChannelSummary[];
  unreadTotal: number;
}

export interface ChannelDetail {
  id: string;
  ref: string;
  kind: ChatChannelKind;
  title: string;
  subtitle: string | null;
  subjectHref: string | null;
  canPost: boolean;
  canModerate: boolean;
  watching: boolean;
  muted: boolean;
  lastReadAt: string | null;
  /** People who can be @mentioned (the channel's audience, work names). */
  members: ChatPerson[];
}

export interface AttachmentDTO {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  isImage: boolean;
}

export interface ReactionDTO {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
}

export interface MessageDTO {
  id: string;
  channelId: string;
  author: ChatPerson;
  body: string;
  /** Names for the mention tokens in `body`. */
  mentions: Record<string, string>;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  attachments: AttachmentDTO[];
  reactions: ReactionDTO[];
  mine: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface MessagePage {
  messages: MessageDTO[];
  /** Cursor for the next older page, or null when the start of the conversation is loaded. */
  olderCursor: string | null;
}

// ------------------------------------------------------------------ facts + access

interface ResolvedChannel {
  row: ChatChannelRow;
  facts: ChannelFacts;
  title: string;
  subtitle: string | null;
  subjectHref: string | null;
}

async function projectFacts(conn: DbOrTx, projectId: string) {
  const [p] = await conn
    .select({ id: projects.id, name: projects.name, ownerId: projects.ownerId, archivedAt: projects.archivedAt, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!p) return null;
  const members = await conn.select({ id: projectMembers.employeeId }).from(projectMembers).where(eq(projectMembers.projectId, projectId));
  return {
    facts: { kind: "project", projectId, ownerId: p.ownerId, memberIds: members.map((m) => m.id), archived: Boolean(p.archivedAt) } satisfies ChannelFacts,
    title: p.name,
    subtitle: p.clientName,
    subjectHref: `/projects/${projectId}`,
  };
}

async function taskFacts(conn: DbOrTx, taskId: string) {
  const [i] = await conn
    .select({
      id: actionItems.id,
      title: actionItems.title,
      creatorId: actionItems.creatorId,
      assigneeEmployeeId: actionItems.assigneeEmployeeId,
      assigneeTeamId: actionItems.assigneeTeamId,
      isPersonal: actionItems.isPersonal,
      deletedAt: actionItems.deletedAt,
    })
    .from(actionItems)
    .where(eq(actionItems.id, taskId))
    .limit(1);
  if (!i) return null;
  return {
    facts: {
      kind: "task",
      taskId,
      item: { creatorId: i.creatorId, assigneeEmployeeId: i.assigneeEmployeeId, assigneeTeamId: i.assigneeTeamId, isPersonal: i.isPersonal },
      deleted: Boolean(i.deletedAt),
    } satisfies ChannelFacts,
    title: i.title,
    subtitle: "Action item",
    subjectHref: `/tasks/${taskId}`,
  };
}

async function teamFacts(conn: DbOrTx, teamId: string) {
  const [t] = await conn.select({ id: teams.id, name: teams.name, archivedAt: teams.archivedAt }).from(teams).where(eq(teams.id, teamId)).limit(1);
  if (!t) return null;
  return { facts: { kind: "team", teamId, archived: Boolean(t.archivedAt) } satisfies ChannelFacts, title: t.name, subtitle: "Team channel", subjectHref: `/teams/${teamId}` };
}

async function dmFacts(conn: DbOrTx, dmKey: string, viewerId: string | null) {
  const participantIds = dmKey.split(":");
  const other = participantIds.find((p) => p !== viewerId) ?? participantIds[0];
  const [o] = await conn.select({ name: employees.displayName }).from(employees).where(eq(employees.id, other)).limit(1);
  return { facts: { kind: "dm", participantIds } satisfies ChannelFacts, title: o?.name ?? "Former colleague", subtitle: "Direct message", subjectHref: `/directory/${other}` };
}

async function resolveRow(conn: DbOrTx, row: ChatChannelRow, viewerId: string | null): Promise<ResolvedChannel | null> {
  const r =
    row.kind === "project"
      ? await projectFacts(conn, row.projectId!)
      : row.kind === "task"
        ? await taskFacts(conn, row.taskId!)
        : row.kind === "team"
          ? await teamFacts(conn, row.teamId!)
          : await dmFacts(conn, row.dmKey!, viewerId);
  return r ? { row, ...r } : null;
}

async function channelRow(conn: DbOrTx, channelId: string): Promise<ChatChannelRow | null> {
  const [row] = await conn.select().from(chatChannels).where(eq(chatChannels.id, channelId)).limit(1);
  return row ?? null;
}

/** Load a channel the actor can read, or throw NotFound (existence is not leaked). */
async function requireReadable(actor: Actor, channelId: string, conn: DbOrTx = db): Promise<ResolvedChannel> {
  const row = await channelRow(conn, channelId);
  const resolved = row ? await resolveRow(conn, row, actor.employeeId) : null;
  if (!resolved || !canReadChannel(actor, resolved.facts)) {
    await audit(actor, "chat.channel.access", { type: "chat_channel", id: channelId }, {}, { outcome: "denied" }).catch(() => undefined);
    throw new NotFoundError("Conversation not found.");
  }
  return resolved;
}

/** SQL twin of `canReadChannel` over `chat_channels` (kept equivalent by tests). */
export function readableChannelsWhere(actor: Actor): SQL {
  const me = actor.employeeId;
  const projectPart = can(actor, "projects.manage")
    ? eq(chatChannels.kind, "project")
    : and(
        eq(chatChannels.kind, "project"),
        or(
          inArray(chatChannels.projectId, db.select({ id: projects.id }).from(projects).where(eq(projects.ownerId, me))),
          inArray(chatChannels.projectId, db.select({ id: projectMembers.projectId }).from(projectMembers).where(eq(projectMembers.employeeId, me))),
        ),
      );
  return or(
    projectPart,
    and(eq(chatChannels.kind, "team"), inArray(chatChannels.teamId, ids(actor.teamIds))),
    and(eq(chatChannels.kind, "task"), inArray(chatChannels.taskId, db.select({ id: actionItems.id }).from(actionItems).where(tasksVisibleTo(actor)))),
    and(eq(chatChannels.kind, "dm"), sql`${chatChannels.dmKey} like ${"%" + me + "%"}`),
  )!;
}

/** Everyone who should hear about activity in a channel (derived members + followers/readers). */
export async function channelAudience(conn: DbOrTx, resolved: ResolvedChannel): Promise<string[]> {
  const out = new Set<string>();
  const f = resolved.facts;
  if (f.kind === "project") {
    out.add(f.ownerId);
    f.memberIds.forEach((m) => out.add(m));
  } else if (f.kind === "task") {
    out.add(f.item.creatorId);
    if (f.item.assigneeEmployeeId) out.add(f.item.assigneeEmployeeId);
    if (f.item.assigneeTeamId && !f.item.isPersonal) {
      const tm = await conn
        .select({ id: teamMemberships.employeeId })
        .from(teamMemberships)
        .where(and(eq(teamMemberships.teamId, f.item.assigneeTeamId), isNull(teamMemberships.leftAt)));
      tm.forEach((m) => out.add(m.id));
    }
  } else if (f.kind === "team") {
    const tm = await conn.select({ id: teamMemberships.employeeId }).from(teamMemberships).where(and(eq(teamMemberships.teamId, f.teamId), isNull(teamMemberships.leftAt)));
    tm.forEach((m) => out.add(m.id));
  } else {
    f.participantIds.forEach((p) => out.add(p));
  }
  if (f.kind !== "dm") {
    const rows = await conn.select({ id: chatChannelMembers.employeeId }).from(chatChannelMembers).where(eq(chatChannelMembers.channelId, resolved.row.id));
    rows.forEach((r) => out.add(r.id));
  }
  if (out.size === 0) return [];
  const active = await conn
    .select({ id: employees.id })
    .from(employees)
    .where(and(inArray(employees.id, [...out]), eq(employees.status, "active")));
  return active.map((a) => a.id);
}

async function fanOut(conn: DbOrTx, audience: readonly string[], data: { type: string } & Record<string, unknown>, exclude?: string) {
  for (const id of audience) {
    if (id === exclude) continue;
    await publish(conn, rt.chat(id), data);
  }
}

// ------------------------------------------------------------------ open / resolve

async function ensureChannel(conn: DbOrTx, kind: ChatChannelKind, subject: string, createdBy: string): Promise<ChatChannelRow> {
  const values =
    kind === "project"
      ? { kind, projectId: subject }
      : kind === "task"
        ? { kind, taskId: subject }
        : kind === "team"
          ? { kind, teamId: subject }
          : { kind, dmKey: subject };
  await conn
    .insert(chatChannels)
    .values({ ...values, createdBy })
    .onConflictDoNothing();
  const col = kind === "project" ? chatChannels.projectId : kind === "task" ? chatChannels.taskId : kind === "team" ? chatChannels.teamId : chatChannels.dmKey;
  const [row] = await conn.select().from(chatChannels).where(eq(col, subject)).limit(1);
  return row;
}

/**
 * Resolve a channel reference to a channel the actor can read, creating the channel row on
 * first use. Unknown or unreadable subjects are reported as "not found".
 */
export async function openChannel(actor: Actor, ref: ChannelRef): Promise<ChannelDetail> {
  if (ref.kind === "id") return getChannel(actor, ref.id);
  let facts: ChannelFacts | null = null;
  let subject = ref.id;
  if (ref.kind === "project") facts = (await projectFacts(db, ref.id))?.facts ?? null;
  else if (ref.kind === "task") facts = (await taskFacts(db, ref.id))?.facts ?? null;
  else if (ref.kind === "team") facts = (await teamFacts(db, ref.id))?.facts ?? null;
  else {
    if (ref.id === actor.employeeId) throw new DomainError("Pick a colleague to message.");
    const [other] = await db.select({ id: employees.id, status: employees.status }).from(employees).where(eq(employees.id, ref.id)).limit(1);
    if (other && other.status === "active") {
      subject = dmKeyFor(actor.employeeId, other.id);
      facts = { kind: "dm", participantIds: subject.split(":") };
    } else if (other) {
      // A former colleague: an existing conversation stays readable, a new one cannot start.
      subject = dmKeyFor(actor.employeeId, other.id);
      const [existing] = await db.select().from(chatChannels).where(eq(chatChannels.dmKey, subject)).limit(1);
      if (existing) return getChannel(actor, existing.id);
    }
  }
  if (!facts || !canReadChannel(actor, facts)) {
    await audit(actor, "chat.channel.access", { type: ref.kind, id: ref.id }, {}, { outcome: "denied" }).catch(() => undefined);
    throw new NotFoundError("Conversation not found.");
  }
  if (actor.readOnly) {
    // "View as" never writes: only an existing channel can be shown.
    const col = ref.kind === "project" ? chatChannels.projectId : ref.kind === "task" ? chatChannels.taskId : ref.kind === "team" ? chatChannels.teamId : chatChannels.dmKey;
    const [existing] = await db.select().from(chatChannels).where(eq(col, subject)).limit(1);
    if (!existing) throw new NotFoundError("No conversation yet.");
    return getChannel(actor, existing.id);
  }
  const row = await ensureChannel(db, ref.kind, subject, actor.employeeId);
  return getChannel(actor, row.id);
}

async function memberState(channelId: string, employeeId: string) {
  const [m] = await db
    .select()
    .from(chatChannelMembers)
    .where(and(eq(chatChannelMembers.channelId, channelId), eq(chatChannelMembers.employeeId, employeeId)))
    .limit(1);
  return m ?? null;
}

function refFor(row: ChatChannelRow, viewerId: string): string {
  if (row.kind === "project") return formatChannelRef({ kind: "project", id: row.projectId! });
  if (row.kind === "task") return formatChannelRef({ kind: "task", id: row.taskId! });
  if (row.kind === "team") return formatChannelRef({ kind: "team", id: row.teamId! });
  const other = row.dmKey!.split(":").find((p) => p !== viewerId) ?? row.dmKey!.split(":")[0];
  return formatChannelRef({ kind: "dm", id: other });
}

export async function getChannel(actor: Actor, channelId: string): Promise<ChannelDetail> {
  const resolved = await requireReadable(actor, channelId);
  const [state, audience] = await Promise.all([memberState(channelId, actor.employeeId), channelAudience(db, resolved)]);
  const people = audience.length
    ? await db
        .select({ id: employees.id, name: employees.displayName, photo: employees.photoFileId })
        .from(employees)
        .where(inArray(employees.id, audience))
        .orderBy(asc(employees.displayName))
    : [];
  return {
    id: resolved.row.id,
    ref: refFor(resolved.row, actor.employeeId),
    kind: resolved.row.kind,
    title: resolved.title,
    subtitle: resolved.subtitle,
    subjectHref: resolved.subjectHref,
    canPost: canPostInChannel(actor, resolved.facts),
    canModerate: canModerateChannel(actor, resolved.facts),
    watching: state?.role === "watcher",
    muted: state?.muted ?? false,
    lastReadAt: state?.lastReadAt?.toISOString() ?? null,
    members: people.map((p) => ({ id: p.id, name: p.name, image: avatar(p.photo) })),
  };
}

// ------------------------------------------------------------------ channel list + unread

async function unreadByChannel(actorId: string, channelIds: string[]): Promise<Map<string, number>> {
  if (channelIds.length === 0) return new Map();
  const rows = await db
    .select({ channelId: chatMessages.channelId, n: sql<number>`count(*)::int` })
    .from(chatMessages)
    .leftJoin(chatChannelMembers, and(eq(chatChannelMembers.channelId, chatMessages.channelId), eq(chatChannelMembers.employeeId, actorId)))
    .where(
      and(
        inArray(chatMessages.channelId, channelIds),
        isNull(chatMessages.deletedAt),
        ne(chatMessages.authorId, actorId),
        or(isNull(chatChannelMembers.lastReadAt), gt(chatMessages.createdAt, chatChannelMembers.lastReadAt)),
      ),
    )
    .groupBy(chatMessages.channelId);
  return new Map(rows.map((r) => [r.channelId, r.n]));
}

/** CHAT-01/03/04: the actor's conversations, grouped, with unread counts. */
export async function listChannels(actor: Actor): Promise<ChannelList> {
  const me = actor.employeeId;
  const myState = db
    .select({ channelId: chatChannelMembers.channelId, muted: chatChannelMembers.muted, role: chatChannelMembers.role })
    .from(chatChannelMembers)
    .where(eq(chatChannelMembers.employeeId, me))
    .as("my_state");
  const manage = can(actor, "projects.manage");

  const [projectRows, teamRows, taskRows, dmRows] = await Promise.all([
    db
      .select({
        projectId: projects.id,
        name: projects.name,
        clientName: clients.name,
        channelId: chatChannels.id,
        lastMessageAt: chatChannels.lastMessageAt,
        muted: myState.muted,
        hasState: myState.channelId,
      })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(chatChannels, eq(chatChannels.projectId, projects.id))
      .leftJoin(myState, eq(myState.channelId, chatChannels.id))
      .where(
        and(
          isNull(projects.archivedAt),
          or(
            eq(projects.ownerId, me),
            exists(db.select({ one: sql`1` }).from(projectMembers).where(and(eq(projectMembers.projectId, projects.id), eq(projectMembers.employeeId, me)))),
            manage ? isNotNull(myState.channelId) : sql`false`,
          ),
        ),
      )
      .orderBy(sql`${chatChannels.lastMessageAt} desc nulls last`, asc(projects.name)),
    db
      .select({ teamId: teams.id, name: teams.name, channelId: chatChannels.id, lastMessageAt: chatChannels.lastMessageAt, muted: myState.muted })
      .from(teams)
      .leftJoin(chatChannels, eq(chatChannels.teamId, teams.id))
      .leftJoin(myState, eq(myState.channelId, chatChannels.id))
      .where(and(inArray(teams.id, ids(actor.teamIds)), isNull(teams.archivedAt)))
      .orderBy(asc(teams.name)),
    db
      .select({ taskId: actionItems.id, title: actionItems.title, channelId: chatChannels.id, lastMessageAt: chatChannels.lastMessageAt, muted: myState.muted })
      .from(chatChannels)
      .innerJoin(actionItems, eq(actionItems.id, chatChannels.taskId))
      .leftJoin(myState, eq(myState.channelId, chatChannels.id))
      .where(
        and(
          eq(chatChannels.kind, "task"),
          isNotNull(chatChannels.lastMessageAt),
          tasksVisibleTo(actor),
          or(
            eq(actionItems.creatorId, me),
            eq(actionItems.assigneeEmployeeId, me),
            and(eq(actionItems.isPersonal, false), inArray(actionItems.assigneeTeamId, ids(actor.teamIds))),
            isNotNull(myState.channelId),
          ),
        ),
      )
      .orderBy(desc(chatChannels.lastMessageAt))
      .limit(25),
    db
      .select({ channelId: chatChannels.id, dmKey: chatChannels.dmKey, lastMessageAt: chatChannels.lastMessageAt, muted: myState.muted })
      .from(chatChannels)
      .leftJoin(myState, eq(myState.channelId, chatChannels.id))
      .where(and(eq(chatChannels.kind, "dm"), sql`${chatChannels.dmKey} like ${"%" + me + "%"}`, isNotNull(chatChannels.lastMessageAt)))
      .orderBy(desc(chatChannels.lastMessageAt))
      .limit(40),
  ]);

  const otherIds = dmRows.map((d) => d.dmKey!.split(":").find((p) => p !== me) ?? me);
  const others = otherIds.length
    ? await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, otherIds))
    : [];
  const nameOf = new Map(others.map((o) => [o.id, o.name]));

  const channelIds = [...projectRows, ...teamRows, ...taskRows, ...dmRows].map((r) => r.channelId).filter((x): x is string => Boolean(x));
  const unread = await unreadByChannel(me, channelIds);
  const u = (id: string | null) => (id ? (unread.get(id) ?? 0) : 0);
  const iso = (d: Date | null) => d?.toISOString() ?? null;

  const list: ChannelList = {
    projects: projectRows.map((p) => ({
      id: p.channelId,
      ref: formatChannelRef({ kind: "project", id: p.projectId }),
      kind: "project",
      title: p.name,
      subtitle: p.clientName,
      unread: u(p.channelId),
      muted: p.muted ?? false,
      lastMessageAt: iso(p.lastMessageAt),
    })),
    teams: teamRows.map((t) => ({
      id: t.channelId,
      ref: formatChannelRef({ kind: "team", id: t.teamId }),
      kind: "team",
      title: t.name,
      subtitle: "Team channel",
      unread: u(t.channelId),
      muted: t.muted ?? false,
      lastMessageAt: iso(t.lastMessageAt),
    })),
    tasks: taskRows.map((t) => ({
      id: t.channelId,
      ref: formatChannelRef({ kind: "task", id: t.taskId }),
      kind: "task",
      title: t.title,
      subtitle: "Action item",
      unread: u(t.channelId),
      muted: t.muted ?? false,
      lastMessageAt: iso(t.lastMessageAt),
    })),
    dms: dmRows.map((d, i) => ({
      id: d.channelId,
      ref: formatChannelRef({ kind: "dm", id: otherIds[i] }),
      kind: "dm",
      title: nameOf.get(otherIds[i]) ?? "Former colleague",
      subtitle: "Direct message",
      unread: u(d.channelId),
      muted: d.muted ?? false,
      lastMessageAt: iso(d.lastMessageAt),
    })),
    unreadTotal: 0,
  };
  list.unreadTotal = [...list.projects, ...list.teams, ...list.tasks, ...list.dms].reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
  return list;
}

/** Top-bar badge: unread messages across the actor's (unmuted) conversations. */
export async function unreadTotal(actor: Actor): Promise<number> {
  return (await listChannels(actor)).unreadTotal;
}

// ------------------------------------------------------------------ messages

function encodeCursor(createdAt: Date, id: string) {
  return `${createdAt.toISOString()}|${id}`;
}
function decodeCursor(c: string): { at: Date; id: string } | null {
  const [iso, id] = c.split("|");
  const at = new Date(iso);
  if (!id || Number.isNaN(at.getTime())) return null;
  return { at, id };
}

async function hydrate(actor: Actor, rows: { id: string; channelId: string; authorId: string; body: string; mentions: string[]; createdAt: Date; editedAt: Date | null; deletedAt: Date | null }[], canModerate: boolean): Promise<MessageDTO[]> {
  if (rows.length === 0) return [];
  const msgIds = rows.map((r) => r.id);
  const personIds = new Set<string>();
  rows.forEach((r) => {
    personIds.add(r.authorId);
    if (!r.deletedAt) parseMentionIds(r.body).forEach((m) => personIds.add(m));
  });
  const [people, atts, reacts] = await Promise.all([
    db.select({ id: employees.id, name: employees.displayName, photo: employees.photoFileId }).from(employees).where(inArray(employees.id, [...personIds])),
    db
      .select({ messageId: chatAttachments.messageId, id: files.id, filename: files.filename, contentType: files.contentType, sizeBytes: files.sizeBytes })
      .from(chatAttachments)
      .innerJoin(files, eq(files.id, chatAttachments.fileId))
      .where(and(inArray(chatAttachments.messageId, msgIds), isNull(files.deletedAt)))
      .orderBy(asc(chatAttachments.createdAt)),
    db
      .select({ messageId: chatReactions.messageId, emoji: chatReactions.emoji, employeeId: chatReactions.employeeId, name: employees.displayName })
      .from(chatReactions)
      .innerJoin(employees, eq(employees.id, chatReactions.employeeId))
      .where(inArray(chatReactions.messageId, msgIds))
      .orderBy(asc(chatReactions.createdAt)),
  ]);
  const person = new Map(people.map((p) => [p.id, { id: p.id, name: p.name, image: avatar(p.photo) }]));
  const attBy = new Map<string, AttachmentDTO[]>();
  atts.forEach((a) => {
    const list = attBy.get(a.messageId) ?? [];
    list.push({ id: a.id, filename: a.filename, contentType: a.contentType, sizeBytes: a.sizeBytes, isImage: IMAGE_TYPES.includes(a.contentType) });
    attBy.set(a.messageId, list);
  });
  const reactBy = new Map<string, Map<string, ReactionDTO>>();
  reacts.forEach((r) => {
    const m = reactBy.get(r.messageId) ?? new Map<string, ReactionDTO>();
    const e = m.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, names: [] };
    e.count += 1;
    if (r.employeeId === actor.employeeId) e.mine = true;
    e.names.push(r.name);
    m.set(r.emoji, e);
    reactBy.set(r.messageId, m);
  });
  return rows.map((r) => {
    const deleted = Boolean(r.deletedAt);
    const mine = r.authorId === actor.employeeId;
    const mentions: Record<string, string> = {};
    if (!deleted) parseMentionIds(r.body).forEach((m) => (mentions[m] = person.get(m)?.name ?? "former colleague"));
    return {
      id: r.id,
      channelId: r.channelId,
      author: person.get(r.authorId) ?? { id: r.authorId, name: "Former colleague", image: null },
      body: deleted ? "" : r.body,
      mentions,
      createdAt: r.createdAt.toISOString(),
      editedAt: r.editedAt?.toISOString() ?? null,
      deleted,
      attachments: deleted ? [] : (attBy.get(r.id) ?? []),
      reactions: deleted ? [] : [...(reactBy.get(r.id)?.values() ?? [])],
      mine,
      canEdit: mine && !deleted && !actor.readOnly,
      canDelete: !deleted && !actor.readOnly && (mine || canModerate),
    };
  });
}

const messageCols = {
  id: chatMessages.id,
  channelId: chatMessages.channelId,
  authorId: chatMessages.authorId,
  body: chatMessages.body,
  mentions: chatMessages.mentions,
  createdAt: chatMessages.createdAt,
  editedAt: chatMessages.editedAt,
  deletedAt: chatMessages.deletedAt,
};

/** Newest-first pages, returned oldest-first for display (infinite scroll upward). */
export async function listMessages(actor: Actor, channelId: string, opts: { before?: string | null; limit?: number } = {}): Promise<MessagePage> {
  const resolved = await requireReadable(actor, channelId);
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 100);
  const cur = opts.before ? decodeCursor(opts.before) : null;
  const rows = await db
    .select(messageCols)
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.channelId, channelId),
        cur ? or(lt(chatMessages.createdAt, cur.at), and(eq(chatMessages.createdAt, cur.at), lt(chatMessages.id, cur.id))) : undefined,
      ),
    )
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  const messages = await hydrate(actor, page, canModerateChannel(actor, resolved.facts));
  return { messages, olderCursor: hasMore && page[0] ? encodeCursor(page[0].createdAt, page[0].id) : null };
}

export async function getMessage(actor: Actor, messageId: string): Promise<MessageDTO> {
  const [row] = await db.select(messageCols).from(chatMessages).where(eq(chatMessages.id, messageId)).limit(1);
  if (!row) throw new NotFoundError("Message not found.");
  const resolved = await requireReadable(actor, row.channelId);
  const [dto] = await hydrate(actor, [row], canModerateChannel(actor, resolved.facts));
  return dto;
}

/** Keep only mentions of people who can read the channel. */
async function validMentions(conn: DbOrTx, resolved: ResolvedChannel, body: string, authorId: string): Promise<string[]> {
  const wanted = parseMentionIds(body).filter((id) => id !== authorId);
  if (wanted.length === 0) return [];
  const audience = new Set(await channelAudience(conn, resolved));
  const out: string[] = [];
  for (const id of wanted.slice(0, 20)) {
    if (audience.has(id)) {
      out.push(id);
      continue;
    }
    const other = await loadActorForEmployee(id, { userId: null, sessionId: null });
    if (other && canReadChannel(other, resolved.facts)) out.push(id);
  }
  return out;
}

function cleanBody(raw: string): string {
  const body = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (body.length > MAX_MESSAGE_LENGTH) throw new DomainError(`Messages can be up to ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`);
  return body;
}

async function requirePostable(actor: Actor, channelId: string, conn: DbOrTx = db) {
  assertWritable(actor);
  const resolved = await requireReadable(actor, channelId, conn);
  if (!canPostInChannel(actor, resolved.facts)) throw new ForbiddenError("This conversation is read-only.");
  return resolved;
}

export async function postMessage(actor: Actor, input: { channelId: string; body: string; attachmentIds?: string[] }): Promise<MessageDTO> {
  const resolved = await requirePostable(actor, input.channelId);
  const body = cleanBody(input.body);
  const attachmentIds = [...new Set(input.attachmentIds ?? [])].slice(0, MAX_ATTACHMENTS_PER_MESSAGE);
  if (!body && attachmentIds.length === 0) throw new DomainError("Write a message or attach a file.");

  const id = await db.transaction(async (tx) => {
    if (attachmentIds.length) {
      const owned = await tx
        .select({ id: files.id })
        .from(files)
        .leftJoin(chatAttachments, eq(chatAttachments.fileId, files.id))
        .where(
          and(
            inArray(files.id, attachmentIds),
            eq(files.ownerKind, CHAT_ATTACHMENT_KIND),
            eq(files.ownerId, input.channelId),
            eq(files.uploadedBy, actor.employeeId),
            isNull(files.deletedAt),
            isNull(chatAttachments.id),
          ),
        );
      if (owned.length !== attachmentIds.length) throw new DomainError("One of the attachments is no longer available. Attach it again.");
    }
    const mentions = await validMentions(tx, resolved, body, actor.employeeId);
    const now = new Date();
    const [msg] = await tx
      .insert(chatMessages)
      .values({ channelId: input.channelId, authorId: actor.employeeId, body, mentions, createdAt: now })
      .returning({ id: chatMessages.id });
    if (attachmentIds.length) await tx.insert(chatAttachments).values(attachmentIds.map((fileId) => ({ messageId: msg.id, fileId })));
    await tx.update(chatChannels).set({ lastMessageAt: now }).where(eq(chatChannels.id, input.channelId));
    await tx
      .insert(chatChannelMembers)
      .values({ channelId: input.channelId, employeeId: actor.employeeId, lastReadAt: now, role: resolved.row.kind === "dm" ? "participant" : "reader" })
      .onConflictDoUpdate({ target: [chatChannelMembers.channelId, chatChannelMembers.employeeId], set: { lastReadAt: now } });
    if (resolved.row.kind === "dm") {
      const other = resolved.row.dmKey!.split(":").find((p) => p !== actor.employeeId);
      if (other) {
        await tx.insert(chatChannelMembers).values({ channelId: input.channelId, employeeId: other, role: "participant" }).onConflictDoNothing();
      }
    }
    if (mentions.length || resolved.row.kind === "dm") {
      await publishEvent(tx, CHAT_POSTED_TOPIC, { messageId: msg.id, mentionIds: mentions });
    }
    const audience = await channelAudience(tx, resolved);
    await fanOut(tx, audience, { type: "chat.message", channelId: input.channelId, messageId: msg.id, authorId: actor.employeeId });
    return msg.id;
  });
  return getMessage(actor, id);
}

export async function editMessage(actor: Actor, input: { messageId: string; body: string }): Promise<MessageDTO> {
  assertWritable(actor);
  const [row] = await db.select(messageCols).from(chatMessages).where(eq(chatMessages.id, input.messageId)).limit(1);
  if (!row) throw new NotFoundError("Message not found.");
  const resolved = await requirePostable(actor, row.channelId);
  if (row.authorId !== actor.employeeId) throw new ForbiddenError("You can only edit your own messages.");
  if (row.deletedAt) throw new DomainError("This message was deleted.");
  const body = cleanBody(input.body);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(chatAttachments).where(eq(chatAttachments.messageId, row.id));
  if (!body && n === 0) throw new DomainError("A message cannot be empty. Delete it instead.");
  await db.transaction(async (tx) => {
    const mentions = await validMentions(tx, resolved, body, actor.employeeId);
    const added = mentions.filter((m) => !row.mentions.includes(m));
    await tx.update(chatMessages).set({ body, mentions, editedAt: new Date() }).where(eq(chatMessages.id, row.id));
    if (added.length) await publishEvent(tx, CHAT_POSTED_TOPIC, { messageId: row.id, mentionIds: added, edited: true });
    await fanOut(tx, await channelAudience(tx, resolved), { type: "chat.message.updated", channelId: row.channelId, messageId: row.id });
  });
  return getMessage(actor, row.id);
}

/** Delete own message, or moderate (delete someone else's) where the actor manages the channel. Moderation is audited. */
export async function deleteMessage(actor: Actor, messageId: string): Promise<void> {
  assertWritable(actor);
  const [row] = await db.select(messageCols).from(chatMessages).where(eq(chatMessages.id, messageId)).limit(1);
  if (!row) throw new NotFoundError("Message not found.");
  const resolved = await requireReadable(actor, row.channelId);
  if (row.deletedAt) return;
  const own = row.authorId === actor.employeeId;
  if (!own && !canModerateChannel(actor, resolved.facts)) {
    await audit(actor, "chat.message.delete", { type: "chat_message", id: row.id }, { channelId: row.channelId }, { outcome: "denied" }).catch(() => undefined);
    throw new ForbiddenError("You can only delete your own messages.");
  }
  const attached = await db.select({ fileId: chatAttachments.fileId }).from(chatAttachments).where(eq(chatAttachments.messageId, row.id));
  await db.transaction(async (tx) => {
    await tx.update(chatMessages).set({ deletedAt: new Date(), deletedById: actor.employeeId, body: "", mentions: [] }).where(eq(chatMessages.id, row.id));
    await tx.delete(chatReactions).where(eq(chatReactions.messageId, row.id));
    for (const a of attached) await deleteFile(actor, a.fileId, tx);
    if (!own) {
      await audit(
        actor,
        "chat.message.moderate_delete",
        { type: "chat_message", id: row.id },
        { channelId: row.channelId, channelKind: resolved.row.kind, authorId: row.authorId },
        { tx },
      );
    }
    await fanOut(tx, await channelAudience(tx, resolved), { type: "chat.message.deleted", channelId: row.channelId, messageId: row.id });
  });
}

export async function toggleReaction(actor: Actor, input: { messageId: string; emoji: string }): Promise<{ added: boolean }> {
  assertWritable(actor);
  if (!isValidReaction(input.emoji)) throw new DomainError("Pick an emoji.");
  const [row] = await db.select(messageCols).from(chatMessages).where(eq(chatMessages.id, input.messageId)).limit(1);
  if (!row || row.deletedAt) throw new NotFoundError("Message not found.");
  const resolved = await requirePostable(actor, row.channelId);
  return db.transaction(async (tx) => {
    const removed = await tx
      .delete(chatReactions)
      .where(and(eq(chatReactions.messageId, row.id), eq(chatReactions.employeeId, actor.employeeId), eq(chatReactions.emoji, input.emoji)))
      .returning({ m: chatReactions.messageId });
    let added = false;
    if (removed.length === 0) {
      const [{ n }] = await tx.select({ n: sql<number>`count(distinct ${chatReactions.emoji})::int` }).from(chatReactions).where(eq(chatReactions.messageId, row.id));
      if (n >= 20) throw new DomainError("This message has as many different reactions as it can take.");
      await tx.insert(chatReactions).values({ messageId: row.id, employeeId: actor.employeeId, emoji: input.emoji }).onConflictDoNothing();
      added = true;
    }
    await fanOut(tx, await channelAudience(tx, resolved), { type: "chat.reaction", channelId: row.channelId, messageId: row.id });
    return { added };
  });
}

export async function markChannelRead(actor: Actor, channelId: string): Promise<void> {
  if (actor.readOnly) return; // "view as" never moves the target's read position
  const resolved = await requireReadable(actor, channelId);
  const now = new Date();
  await db
    .insert(chatChannelMembers)
    .values({ channelId, employeeId: actor.employeeId, lastReadAt: now, role: resolved.row.kind === "dm" ? "participant" : "reader" })
    .onConflictDoUpdate({ target: [chatChannelMembers.channelId, chatChannelMembers.employeeId], set: { lastReadAt: now } });
  await publish(db, rt.chat(actor.employeeId), { type: "chat.read", channelId });
}

/** Typing indicator: ephemeral, never stored. Carries the work name so viewers need no lookup. */
export async function sendTyping(actor: Actor, channelId: string): Promise<void> {
  if (actor.readOnly) return;
  const resolved = await requireReadable(actor, channelId);
  if (!canPostInChannel(actor, resolved.facts)) return;
  await fanOut(db, await channelAudience(db, resolved), { type: "chat.typing", channelId, employeeId: actor.employeeId, name: actor.name }, actor.employeeId);
}

/** Follow / unfollow a task thread (watchers get unread counts and live updates). */
export async function setWatching(actor: Actor, channelId: string, watching: boolean): Promise<void> {
  assertWritable(actor);
  const resolved = await requireReadable(actor, channelId);
  if (resolved.row.kind !== "task") throw new DomainError("Only action item threads can be followed.");
  const role = watching ? "watcher" : "reader";
  await db
    .insert(chatChannelMembers)
    .values({ channelId, employeeId: actor.employeeId, role })
    .onConflictDoUpdate({ target: [chatChannelMembers.channelId, chatChannelMembers.employeeId], set: { role } });
}

export async function setMuted(actor: Actor, channelId: string, muted: boolean): Promise<void> {
  assertWritable(actor);
  const resolved = await requireReadable(actor, channelId);
  await db
    .insert(chatChannelMembers)
    .values({ channelId, employeeId: actor.employeeId, muted, role: resolved.row.kind === "dm" ? "participant" : "reader" })
    .onConflictDoUpdate({ target: [chatChannelMembers.channelId, chatChannelMembers.employeeId], set: { muted } });
  await publish(db, rt.chat(actor.employeeId), { type: "chat.read", channelId });
}

// ------------------------------------------------------------------ search (CHAT-07)

export interface SearchHit {
  message: MessageDTO;
  channel: { id: string; ref: string; kind: ChatChannelKind; title: string };
}

export async function searchMessages(actor: Actor, rawQ: string, opts: { channelId?: string; limit?: number } = {}): Promise<SearchHit[]> {
  const q = rawQ.trim().slice(0, 120);
  if (q.length < 2) return [];
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const tsq = sql`websearch_to_tsquery('english', ${q})`;
  const rows = await db
    .select(messageCols)
    .from(chatMessages)
    .innerJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
    .where(
      and(
        readableChannelsWhere(actor),
        isNull(chatMessages.deletedAt),
        opts.channelId ? eq(chatMessages.channelId, opts.channelId) : undefined,
        or(sql`to_tsvector('english', ${chatMessages.body}) @@ ${tsq}`, sql`${chatMessages.body} ilike ${like}`),
      ),
    )
    .orderBy(sql`ts_rank(to_tsvector('english', ${chatMessages.body}), ${tsq}) desc`, desc(chatMessages.createdAt))
    .limit(Math.min(opts.limit ?? 30, 50));
  if (rows.length === 0) return [];
  const channelIds = [...new Set(rows.map((r) => r.channelId))];
  const resolvedBy = new Map<string, ResolvedChannel>();
  for (const cid of channelIds) {
    const row = await channelRow(db, cid);
    const r = row ? await resolveRow(db, row, actor.employeeId) : null;
    // Belt and braces: the SQL predicate and the policy must agree; drop anything that does not.
    if (r && canReadChannel(actor, r.facts)) resolvedBy.set(cid, r);
  }
  const visible = rows.filter((r) => resolvedBy.has(r.channelId));
  const dtos = await hydrate(actor, visible, false);
  return dtos.map((m) => {
    const r = resolvedBy.get(m.channelId)!;
    return { message: m, channel: { id: r.row.id, ref: refFor(r.row, actor.employeeId), kind: r.row.kind, title: r.title } };
  });
}

// ------------------------------------------------------------------ attachments (CHAT-06)

export async function uploadAttachment(actor: Actor, channelId: string, file: { filename: string; body: Buffer }): Promise<AttachmentDTO> {
  await requirePostable(actor, channelId);
  const row = await storeFile(actor, {
    ownerKind: CHAT_ATTACHMENT_KIND,
    ownerId: channelId,
    filename: file.filename,
    body: file.body,
    allowedTypes: ATTACHMENT_TYPES,
    maxBytes: MAX_ATTACHMENT_BYTES,
  });
  return { id: row.id, filename: row.filename, contentType: row.contentType, sizeBytes: row.sizeBytes, isImage: IMAGE_TYPES.includes(row.contentType) };
}

/**
 * File policy for "chat.attachment": the file's channel must be readable, and the file must be
 * attached to a message that still exists, or be the reader's own not-yet-sent upload.
 */
export async function canReadAttachment(actor: Actor, file: FileRow): Promise<boolean> {
  if (!file.ownerId) return false;
  const row = await channelRow(db, file.ownerId);
  const resolved = row ? await resolveRow(db, row, actor.employeeId) : null;
  if (!resolved || !canReadChannel(actor, resolved.facts)) return false;
  const [att] = await db
    .select({ deletedAt: chatMessages.deletedAt, channelId: chatMessages.channelId })
    .from(chatAttachments)
    .innerJoin(chatMessages, eq(chatMessages.id, chatAttachments.messageId))
    .where(eq(chatAttachments.fileId, file.id))
    .limit(1);
  if (att) return !att.deletedAt && att.channelId === file.ownerId;
  return file.uploadedBy === actor.employeeId;
}

export async function attachmentUrl(actor: Actor, fileId: string, inline: boolean): Promise<string> {
  const [f] = await db.select({ ownerKind: files.ownerKind }).from(files).where(eq(files.id, fileId)).limit(1);
  if (!f || f.ownerKind !== CHAT_ATTACHMENT_KIND) throw new NotFoundError("File not found.");
  return createFileUrl(actor, fileId, { inline, ttlSeconds: 300 });
}

// ------------------------------------------------------------------ notifications (CHAT-05)

/**
 * Worker side of `chat.message.posted`: notify mentioned people (in-app + email per the
 * platform rules, which include the dev email guard and quiet hours) and the other party of a
 * DM. Each recipient's access is re-checked now, with a fresh actor.
 */
export async function deliverMessageNotifications(messageId: string, mentionIds: string[]): Promise<number> {
  const [row] = await db.select(messageCols).from(chatMessages).where(eq(chatMessages.id, messageId)).limit(1);
  if (!row || row.deletedAt) return 0;
  const chRow = await channelRow(db, row.channelId);
  if (!chRow) return 0;
  const [author] = await db.select({ name: employees.displayName }).from(employees).where(eq(employees.id, row.authorId)).limit(1);
  const authorName = author?.name ?? "A colleague";
  const names = new Map<string, string>();
  const ids = parseMentionIds(row.body);
  if (ids.length) {
    const ps = await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, ids));
    ps.forEach((p) => names.set(p.id, p.name));
  }
  const preview = plainPreview(row.body, (id) => names.get(id)) || "Sent an attachment";
  const href = `/chat?c=id:${row.channelId}&m=${row.id}`;
  let sent = 0;

  const muted = new Set(
    (
      await db
        .select({ id: chatChannelMembers.employeeId })
        .from(chatChannelMembers)
        .where(and(eq(chatChannelMembers.channelId, row.channelId), eq(chatChannelMembers.muted, true)))
    ).map((m) => m.id),
  );

  const mentionTargets = [...new Set(mentionIds)].filter((id) => id !== row.authorId && row.mentions.includes(id));
  for (const id of mentionTargets) {
    const recipient = await loadActorForEmployee(id, { userId: null, sessionId: null });
    if (!recipient) continue;
    const resolved = await resolveRow(db, chRow, id);
    if (!resolved || !canReadChannel(recipient, resolved.facts)) continue;
    const where = chRow.kind === "dm" ? "a direct message" : resolved.title;
    sent += await notify({
      to: [id],
      type: "chat.mentioned",
      title: `${authorName} mentioned you in ${where}`,
      body: preview,
      href,
      entity: { type: "chat_message", id: row.id },
      actorId: row.authorId,
      dedupeKey: `chat.mention:${row.id}`,
    });
  }

  if (chRow.kind === "dm") {
    const other = chRow.dmKey!.split(":").find((p) => p !== row.authorId);
    if (other && !mentionTargets.includes(other) && !muted.has(other)) {
      const hour = row.createdAt.toISOString().slice(0, 13);
      sent += await notify({
        to: [other],
        type: "chat.direct",
        title: `New message from ${authorName}`,
        body: preview,
        href,
        entity: { type: "chat_channel", id: chRow.id },
        actorId: row.authorId,
        dedupeKey: `chat.dm:${chRow.id}:${hour}`,
      });
    }
  }
  return sent;
}
