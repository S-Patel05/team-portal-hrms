import "server-only";
import { and, asc, desc, eq, exists, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can, scopeOf } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { employees } from "@/modules/org/schema";
import { assertTeamTextClean } from "@/modules/ai/egress";
import { clientContacts, clients, projectMembers, projects, type ProjectRow, type ProjectStatus, type ProjectType } from "./schema";

/**
 * Clients & projects (ENG-01). Access model:
 *  - read:       `projects.read` at org scope (leads, managers, admins) sees every project;
 *                at self scope (employees) only projects they are a member or owner of.
 *  - contribute: read access + `engine.run` (upload sources, chat with the engine).
 *  - manage:     `projects.manage` (managers, admins, super admin): edit, members, connectors.
 * Other modules authorize project-scoped work with `assertProjectAccess()`.
 */

export type ProjectAccessLevel = "read" | "contribute" | "manage";

export interface ProjectAccess {
  read: boolean;
  contribute: boolean;
  manage: boolean;
  isMember: boolean;
}

async function isMember(projectId: string, employeeId: string, conn: DbOrTx = db): Promise<boolean> {
  const [m] = await conn
    .select({ id: projectMembers.employeeId })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.employeeId, employeeId)))
    .limit(1);
  return Boolean(m);
}

/** Pure decision given membership (unit-testable). */
export function decideProjectAccess(actor: Actor, project: Pick<ProjectRow, "ownerId">, member: boolean): ProjectAccess {
  const readScope = scopeOf(actor, "projects.read");
  const involved = member || project.ownerId === actor.employeeId;
  const manage = can(actor, "projects.manage");
  const read = manage || readScope === "org" || readScope === "team" || (readScope === "self" && involved);
  const runScope = scopeOf(actor, "engine.run");
  const contribute = read && (runScope === "org" || runScope === "team" || (runScope === "self" && involved) || manage);
  return { read, contribute, manage, isMember: involved };
}

export async function getProjectAccess(actor: Actor, project: ProjectRow, conn: DbOrTx = db): Promise<ProjectAccess> {
  return decideProjectAccess(actor, project, await isMember(project.id, actor.employeeId, conn));
}

/**
 * Load a project the actor may access at `level`, or throw. A project the actor cannot
 * read is reported as "not found" so its existence does not leak.
 */
export async function assertProjectAccess(actor: Actor, projectId: string, level: ProjectAccessLevel = "read", conn: DbOrTx = db) {
  const [project] = await conn.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) throw new NotFoundError("Project not found.");
  const access = await getProjectAccess(actor, project, conn);
  if (!access.read) {
    await audit(actor, "project.access", { type: "project", id: projectId }, { level }, { outcome: "denied" }).catch(() => undefined);
    throw new NotFoundError("Project not found.");
  }
  if (level !== "read" && !access[level]) {
    await audit(actor, "project.access", { type: "project", id: projectId }, { level }, { outcome: "denied" }).catch(() => undefined);
    throw new ForbiddenError(level === "manage" ? "Only a manager can change this project." : "You can view this project but not work in it.");
  }
  if (level !== "read") assertWritable(actor);
  return { project, access };
}

/** SQL predicate: projects visible to the actor (equivalent to `access.read` per row). */
export function projectVisibilityWhere(actor: Actor): SQL {
  if (can(actor, "projects.manage")) return sql`true`;
  const scope = scopeOf(actor, "projects.read");
  if (scope === "org" || scope === "team") return sql`true`;
  if (scope !== "self") return sql`false`;
  return or(
    eq(projects.ownerId, actor.employeeId),
    exists(
      db
        .select({ one: sql`1` })
        .from(projectMembers)
        .where(and(eq(projectMembers.projectId, projects.id), eq(projectMembers.employeeId, actor.employeeId))),
    ),
  )!;
}

function canSeeAllClients(actor: Actor) {
  return can(actor, "clients.manage") || scopeOf(actor, "projects.read") === "org";
}

// ------------------------------------------------------------------ clients

export interface ClientListItem {
  id: string;
  name: string;
  industry: string | null;
  location: string | null;
  status: "prospect" | "active" | "archived";
  projectCount: number;
  activeProjectCount: number;
  primaryContact: string | null;
  updatedAt: Date;
}

export async function listClients(actor: Actor, opts: { includeArchived?: boolean; q?: string } = {}): Promise<ClientListItem[]> {
  if (!canSeeAllClients(actor) && !scopeOf(actor, "projects.read")) throw new ForbiddenError();
  const conds: SQL[] = [];
  if (!opts.includeArchived) conds.push(sql`${clients.status} <> 'archived'`);
  if (opts.q) conds.push(ilike(clients.name, `%${opts.q.replace(/[%_]/g, "")}%`));
  if (!canSeeAllClients(actor)) {
    conds.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(projects)
          .where(and(eq(projects.clientId, clients.id), projectVisibilityWhere(actor))),
      ),
    );
  }
  const rows = await db
    .select({
      id: clients.id,
      name: clients.name,
      industry: clients.industry,
      location: clients.location,
      status: clients.status,
      updatedAt: clients.updatedAt,
      projectCount: sql<number>`(select count(*)::int from ${projects} p where p.client_id = ${clients.id})`,
      activeProjectCount: sql<number>`(select count(*)::int from ${projects} p where p.client_id = ${clients.id} and p.status <> 'closed' and p.archived_at is null)`,
      primaryContact: sql<string | null>`(select c.name from ${clientContacts} c where c.client_id = ${clients.id} order by c.is_primary desc, c.created_at asc limit 1)`,
    })
    .from(clients)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(clients.name));
  return rows;
}

export async function getClient(actor: Actor, clientId: string) {
  const [client] = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
  if (!client) throw new NotFoundError("Client not found.");
  const visibleProjects = await listProjects(actor, { clientId });
  if (!canSeeAllClients(actor) && visibleProjects.length === 0) throw new NotFoundError("Client not found.");
  const contacts = await db.select().from(clientContacts).where(eq(clientContacts.clientId, clientId)).orderBy(desc(clientContacts.isPrimary), asc(clientContacts.createdAt));
  let owner: { id: string; name: string } | null = null;
  if (client.accountOwnerId) {
    const [o] = await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(eq(employees.id, client.accountOwnerId));
    owner = o ?? null;
  }
  return { client, contacts, projects: visibleProjects, owner, canManage: can(actor, "clients.manage") };
}

export interface ClientInput {
  name: string;
  industry?: string | null;
  website?: string | null;
  location?: string | null;
  status?: "prospect" | "active" | "archived";
  notes?: string | null;
  accountOwnerId?: string | null;
}

function cleanWebsite(w?: string | null): string | null {
  const v = w?.trim();
  if (!v) return null;
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
    return u.toString().replace(/\/$/, "");
  } catch {
    throw new DomainError("Enter a valid website address.", { website: ["Enter a valid website address."] });
  }
}

export async function createClient(actor: Actor, input: ClientInput & { contact?: { name: string; title?: string | null; email?: string | null; phone?: string | null } | null }) {
  assertWritable(actor);
  authorize(actor, "clients.manage");
  const name = input.name.trim();
  if (!name) throw new DomainError("Client name is required.", { name: ["Required"] });
  return db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: clients.id }).from(clients).where(sql`lower(${clients.name}) = lower(${name})`).limit(1);
    if (dupe) throw new ConflictError("A client with this name already exists.");
    const [row] = await tx
      .insert(clients)
      .values({
        name,
        industry: input.industry?.trim() || null,
        website: cleanWebsite(input.website),
        location: input.location?.trim() || null,
        status: input.status ?? "active",
        notes: input.notes?.trim() || null,
        accountOwnerId: input.accountOwnerId ?? actor.employeeId,
        createdBy: actor.employeeId,
      })
      .returning();
    if (input.contact?.name?.trim()) {
      await tx.insert(clientContacts).values({
        clientId: row.id,
        name: input.contact.name.trim(),
        title: input.contact.title?.trim() || null,
        email: input.contact.email?.trim().toLowerCase() || null,
        phone: input.contact.phone?.trim() || null,
        isPrimary: true,
      });
    }
    await audit(actor, "client.create", { type: "client", id: row.id }, { name }, { tx });
    return row;
  });
}

export async function updateClient(actor: Actor, clientId: string, input: ClientInput) {
  assertWritable(actor);
  authorize(actor, "clients.manage");
  const [existing] = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
  if (!existing) throw new NotFoundError("Client not found.");
  const name = input.name.trim();
  if (!name) throw new DomainError("Client name is required.", { name: ["Required"] });
  return db.transaction(async (tx) => {
    const [dupe] = await tx
      .select({ id: clients.id })
      .from(clients)
      .where(and(sql`lower(${clients.name}) = lower(${name})`, sql`${clients.id} <> ${clientId}`))
      .limit(1);
    if (dupe) throw new ConflictError("A client with this name already exists.");
    const status = input.status ?? existing.status;
    const [row] = await tx
      .update(clients)
      .set({
        name,
        industry: input.industry?.trim() || null,
        website: cleanWebsite(input.website),
        location: input.location?.trim() || null,
        status,
        notes: input.notes?.trim() || null,
        accountOwnerId: input.accountOwnerId ?? existing.accountOwnerId,
        archivedAt: status === "archived" ? (existing.archivedAt ?? new Date()) : null,
      })
      .where(eq(clients.id, clientId))
      .returning();
    const fields = (["name", "industry", "website", "location", "status", "notes", "accountOwnerId"] as const).filter(
      (k) => (existing as Record<string, unknown>)[k] !== (row as Record<string, unknown>)[k],
    );
    await audit(actor, "client.update", { type: "client", id: clientId }, { fields }, { tx });
    return row;
  });
}

export async function addContact(actor: Actor, clientId: string, input: { name: string; title?: string | null; email?: string | null; phone?: string | null; isPrimary?: boolean; notes?: string | null }) {
  assertWritable(actor);
  authorize(actor, "clients.manage");
  const [client] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId)).limit(1);
  if (!client) throw new NotFoundError("Client not found.");
  if (!input.name.trim()) throw new DomainError("Contact name is required.", { name: ["Required"] });
  return db.transaction(async (tx) => {
    if (input.isPrimary) await tx.update(clientContacts).set({ isPrimary: false }).where(eq(clientContacts.clientId, clientId));
    const [row] = await tx
      .insert(clientContacts)
      .values({
        clientId,
        name: input.name.trim(),
        title: input.title?.trim() || null,
        email: input.email?.trim().toLowerCase() || null,
        phone: input.phone?.trim() || null,
        isPrimary: input.isPrimary ?? false,
        notes: input.notes?.trim() || null,
      })
      .returning();
    await audit(actor, "client.contact.add", { type: "client", id: clientId }, { contactId: row.id }, { tx });
    return row;
  });
}

export async function removeContact(actor: Actor, clientId: string, contactId: string) {
  assertWritable(actor);
  authorize(actor, "clients.manage");
  const res = await db
    .delete(clientContacts)
    .where(and(eq(clientContacts.id, contactId), eq(clientContacts.clientId, clientId)))
    .returning({ id: clientContacts.id });
  if (res.length === 0) throw new NotFoundError("Contact not found.");
  await audit(actor, "client.contact.remove", { type: "client", id: clientId }, { contactId });
}

// ------------------------------------------------------------------ projects

export interface ProjectListItem {
  id: string;
  name: string;
  code: string;
  type: ProjectType;
  status: ProjectStatus;
  deadline: string | null;
  clientId: string;
  clientName: string;
  ownerId: string;
  ownerName: string;
  memberCount: number;
  sourceCount: number;
  updatedAt: Date;
}

export async function listProjects(actor: Actor, opts: { clientId?: string; status?: ProjectStatus | "open"; mine?: boolean; q?: string } = {}): Promise<ProjectListItem[]> {
  if (!scopeOf(actor, "projects.read") && !can(actor, "projects.manage")) return [];
  const conds: SQL[] = [projectVisibilityWhere(actor), isNull(projects.archivedAt)];
  if (opts.clientId) conds.push(eq(projects.clientId, opts.clientId));
  if (opts.status === "open") conds.push(sql`${projects.status} <> 'closed'`);
  else if (opts.status) conds.push(eq(projects.status, opts.status));
  if (opts.q) {
    const q = `%${opts.q.replace(/[%_]/g, "")}%`;
    conds.push(or(ilike(projects.name, q), ilike(projects.code, q), ilike(clients.name, q))!);
  }
  if (opts.mine) {
    conds.push(
      or(
        eq(projects.ownerId, actor.employeeId),
        exists(db.select({ one: sql`1` }).from(projectMembers).where(and(eq(projectMembers.projectId, projects.id), eq(projectMembers.employeeId, actor.employeeId)))),
      )!,
    );
  }
  return db
    .select({
      id: projects.id,
      name: projects.name,
      code: projects.code,
      type: projects.type,
      status: projects.status,
      deadline: projects.deadline,
      clientId: projects.clientId,
      clientName: clients.name,
      ownerId: projects.ownerId,
      ownerName: employees.displayName,
      memberCount: sql<number>`(select count(*)::int from ${projectMembers} m where m.project_id = ${projects.id})`,
      sourceCount: sql<number>`(select count(*)::int from engine_sources s where s.project_id = ${projects.id} and s.deleted_at is null)`,
      updatedAt: projects.updatedAt,
    })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .innerJoin(employees, eq(employees.id, projects.ownerId))
    .where(and(...conds))
    .orderBy(desc(projects.updatedAt));
}

export interface ProjectMemberView {
  employeeId: string;
  name: string;
  designation: string;
  photoFileId: string | null;
  role: "owner" | "member" | "reviewer";
  addedAt: Date;
}

export async function listProjectMembers(projectId: string, conn: DbOrTx = db): Promise<ProjectMemberView[]> {
  return conn
    .select({
      employeeId: projectMembers.employeeId,
      name: employees.displayName,
      designation: employees.designation,
      photoFileId: employees.photoFileId,
      role: projectMembers.role,
      addedAt: projectMembers.addedAt,
    })
    .from(projectMembers)
    .innerJoin(employees, eq(employees.id, projectMembers.employeeId))
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(sql`case ${projectMembers.role} when 'owner' then 0 when 'member' then 1 else 2 end`, asc(employees.displayName));
}

export async function getProject(actor: Actor, projectId: string) {
  const { project, access } = await assertProjectAccess(actor, projectId, "read");
  const [client] = await db.select().from(clients).where(eq(clients.id, project.clientId)).limit(1);
  const [owner] = await db.select({ id: employees.id, name: employees.displayName, designation: employees.designation }).from(employees).where(eq(employees.id, project.ownerId));
  const members = await listProjectMembers(projectId);
  return { project, client: client!, owner: owner ?? null, members, access };
}

export interface ProjectInput {
  clientId: string;
  name: string;
  type: ProjectType;
  deadline?: string | null;
  ownerId: string;
  summary?: string | null;
  code?: string | null;
  memberIds?: string[];
}

function codeFrom(clientName: string, projectName: string): string {
  const initials = (s: string) =>
    s
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map((w) => w[0]!.toUpperCase())
      .join("")
      .slice(0, 4);
  const word = projectName.split(/[^A-Za-z0-9]+/).filter((w) => w.length > 2)[0] ?? projectName;
  return `${initials(clientName) || "PRJ"}-${word.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "PROJ"}`;
}

function validateDeadline(d?: string | null): string | null {
  if (!d) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) {
    throw new DomainError("Enter a valid deadline date.", { deadline: ["Use a valid date."] });
  }
  return d;
}

async function assertActiveEmployees(ids: string[], conn: DbOrTx) {
  if (ids.length === 0) return;
  const rows = await conn.select({ id: employees.id, status: employees.status }).from(employees).where(inArray(employees.id, ids));
  if (rows.length !== new Set(ids).size || rows.some((r) => r.status !== "active")) {
    throw new DomainError("Pick active employees only.");
  }
}

export async function createProject(actor: Actor, input: ProjectInput) {
  assertWritable(actor);
  authorize(actor, "projects.manage");
  const name = input.name.trim();
  if (!name) throw new DomainError("Project name is required.", { name: ["Required"] });
  const deadline = validateDeadline(input.deadline);
  // The internal summary goes into every engine and generation prompt (BUILD-CONTRACT §9).
  await assertTeamTextClean(null, { summary: input.summary });
  return db.transaction(async (tx) => {
    const [client] = await tx.select().from(clients).where(eq(clients.id, input.clientId)).limit(1);
    if (!client) throw new NotFoundError("Client not found.");
    if (client.status === "archived") throw new DomainError("This client is archived. Reactivate it first.");
    const memberIds = [...new Set((input.memberIds ?? []).filter((id) => id !== input.ownerId))];
    await assertActiveEmployees([input.ownerId, ...memberIds], tx);

    let code = (input.code?.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "") || codeFrom(client.name, name)).slice(0, 20);
    for (let i = 2; ; i++) {
      const [taken] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.code, code)).limit(1);
      if (!taken) break;
      if (input.code) throw new ConflictError("That project code is already in use.");
      code = `${code.replace(/-\d+$/, "")}-${i}`;
    }
    const [row] = await tx
      .insert(projects)
      .values({ clientId: client.id, name, code, type: input.type, deadline, ownerId: input.ownerId, summary: input.summary?.trim() || null, createdBy: actor.employeeId })
      .returning();
    await tx.insert(projectMembers).values([
      { projectId: row.id, employeeId: input.ownerId, role: "owner" as const, addedBy: actor.employeeId },
      ...memberIds.map((id) => ({ projectId: row.id, employeeId: id, role: "member" as const, addedBy: actor.employeeId })),
    ]);
    await tx.update(clients).set({ updatedAt: new Date() }).where(eq(clients.id, client.id));
    await audit(actor, "project.create", { type: "project", id: row.id }, { clientId: client.id, type: input.type }, { tx });
    await notify(
      {
        to: [input.ownerId, ...memberIds],
        type: "project.member.added",
        title: `You were added to ${name}`,
        body: `${client.name} · ${actor.name} set up this project.`,
        href: `/projects/${row.id}`,
        entity: { type: "project", id: row.id },
        actorId: actor.employeeId,
      },
      tx,
    );
    return row;
  });
}

export async function updateProject(
  actor: Actor,
  projectId: string,
  input: Partial<Omit<ProjectInput, "clientId" | "memberIds">> & { status?: ProjectStatus },
) {
  const { project } = await assertProjectAccess(actor, projectId, "manage");
  const patch: Partial<typeof projects.$inferInsert> = {};
  if (input.name !== undefined) {
    const n = input.name.trim();
    if (!n) throw new DomainError("Project name is required.", { name: ["Required"] });
    patch.name = n;
  }
  if (input.type) patch.type = input.type;
  if (input.status) patch.status = input.status;
  if (input.deadline !== undefined) patch.deadline = validateDeadline(input.deadline);
  if (input.summary !== undefined) patch.summary = input.summary?.trim() || null;
  // The internal summary goes into every engine and generation prompt (BUILD-CONTRACT §9, PROP-04).
  await assertTeamTextClean(projectId, { summary: patch.summary });
  return db.transaction(async (tx) => {
    if (input.ownerId && input.ownerId !== project.ownerId) {
      await assertActiveEmployees([input.ownerId], tx);
      patch.ownerId = input.ownerId;
      await tx.update(projectMembers).set({ role: "member" }).where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.employeeId, project.ownerId)));
      await tx
        .insert(projectMembers)
        .values({ projectId, employeeId: input.ownerId, role: "owner", addedBy: actor.employeeId })
        .onConflictDoUpdate({ target: [projectMembers.projectId, projectMembers.employeeId], set: { role: "owner" } });
    }
    const [row] = await tx.update(projects).set(patch).where(eq(projects.id, projectId)).returning();
    await audit(actor, "project.update", { type: "project", id: projectId }, { fields: Object.keys(patch), status: input.status }, { tx });
    return row;
  });
}

export async function addProjectMember(actor: Actor, projectId: string, employeeId: string, role: "member" | "reviewer" = "member") {
  const { project } = await assertProjectAccess(actor, projectId, "manage");
  return db.transaction(async (tx) => {
    await assertActiveEmployees([employeeId], tx);
    const inserted = await tx
      .insert(projectMembers)
      .values({ projectId, employeeId, role, addedBy: actor.employeeId })
      .onConflictDoNothing()
      .returning({ id: projectMembers.employeeId });
    if (inserted.length === 0) throw new ConflictError("That person is already on this project.");
    await audit(actor, "project.member.add", { type: "project", id: projectId }, { employeeId, role }, { tx });
    await notify(
      {
        to: [employeeId],
        type: "project.member.added",
        title: `You were added to ${project.name}`,
        body: `${actor.name} added you as a ${role}.`,
        href: `/projects/${projectId}`,
        entity: { type: "project", id: projectId },
        actorId: actor.employeeId,
      },
      tx,
    );
  });
}

export async function removeProjectMember(actor: Actor, projectId: string, employeeId: string) {
  const { project } = await assertProjectAccess(actor, projectId, "manage");
  if (employeeId === project.ownerId) throw new DomainError("Change the project owner before removing them.");
  const res = await db
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.employeeId, employeeId)))
    .returning({ id: projectMembers.employeeId });
  if (res.length === 0) throw new NotFoundError("That person is not on this project.");
  await audit(actor, "project.member.remove", { type: "project", id: projectId }, { employeeId });
}

/** Active employees for owner/member pickers. */
export async function listAssignablePeople(actor: Actor) {
  if (!can(actor, "projects.manage") && !can(actor, "clients.manage")) throw new ForbiddenError();
  return db
    .select({ id: employees.id, name: employees.displayName, designation: employees.designation, role: employees.role })
    .from(employees)
    .where(eq(employees.status, "active"))
    .orderBy(asc(employees.displayName));
}

/** Minimal client options for the new-project form. */
export async function listClientOptions(actor: Actor) {
  authorize(actor, "projects.manage");
  return db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(sql`${clients.status} <> 'archived'`)
    .orderBy(asc(clients.name));
}

export { PROJECT_STATUS_LABELS, PROJECT_TYPE_LABELS } from "./labels";
