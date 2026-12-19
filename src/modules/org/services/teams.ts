import "server-only";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize } from "@/platform/authz/policy";
import { ConflictError, DomainError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { publish, channels } from "@/platform/realtime/publish";
import type { Actor } from "@/platform/authz/actor";
import { employees, teamMemberships, teamTypes, teams } from "../schema";
import { photoUrl } from "./shared";

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60) || "team"
  );
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const teamTypeSchema = z.object({ name: z.string().trim().min(2, "Name the team type").max(40), description: optionalText(200) });
export const teamSchema = z.object({
  name: z.string().trim().min(2, "Name the team").max(60),
  teamTypeId: z.string().uuid("Pick a team type"),
  description: optionalText(300),
});

// ------------------------------------------------------------------ reads (people.read)

export async function listTeamTypes(actor: Actor) {
  authorize(actor, "people.read");
  const used = sql<number>`(select count(*)::int from teams t where t.team_type_id = ${teamTypes.id} and t.archived_at is null)`;
  return db.select({ id: teamTypes.id, name: teamTypes.name, slug: teamTypes.slug, description: teamTypes.description, teamCount: used }).from(teamTypes).orderBy(asc(teamTypes.name));
}

export async function listTeams(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  authorize(actor, "people.read");
  const rows = await db
    .select({
      id: teams.id,
      name: teams.name,
      slug: teams.slug,
      description: teams.description,
      archivedAt: teams.archivedAt,
      typeId: teamTypes.id,
      typeName: teamTypes.name,
    })
    .from(teams)
    .innerJoin(teamTypes, eq(teamTypes.id, teams.teamTypeId))
    .where(opts.includeArchived ? undefined : isNull(teams.archivedAt))
    .orderBy(asc(teamTypes.name), asc(teams.name));
  const members = await db
    .select({
      teamId: teamMemberships.teamId,
      employeeId: employees.id,
      name: employees.displayName,
      photoFileId: employees.photoFileId,
      isLead: teamMemberships.isLead,
      isPrimary: teamMemberships.isPrimary,
      timezone: employees.timezone,
    })
    .from(teamMemberships)
    .innerJoin(employees, eq(employees.id, teamMemberships.employeeId))
    .where(and(isNull(teamMemberships.leftAt), eq(employees.status, "active")))
    .orderBy(sql`${teamMemberships.isLead} desc`, asc(employees.displayName));
  return rows.map((t) => {
    const m = members.filter((x) => x.teamId === t.id).map(({ photoFileId, ...r }) => ({ ...r, photoUrl: photoUrl(photoFileId) }));
    return { ...t, members: m, leads: m.filter((x) => x.isLead), memberCount: m.length, timezones: [...new Set(m.map((x) => x.timezone))] };
  });
}

export async function getTeam(actor: Actor, teamId: string) {
  authorize(actor, "people.read");
  const [t] = await db
    .select({ team: teams, typeName: teamTypes.name })
    .from(teams)
    .innerJoin(teamTypes, eq(teamTypes.id, teams.teamTypeId))
    .where(eq(teams.id, teamId));
  if (!t) throw new NotFoundError("Team not found.");
  const members = await db
    .select({
      membershipId: teamMemberships.id,
      employeeId: employees.id,
      name: employees.displayName,
      code: employees.employeeCode,
      designation: employees.designation,
      timezone: employees.timezone,
      photoFileId: employees.photoFileId,
      isLead: teamMemberships.isLead,
      isPrimary: teamMemberships.isPrimary,
      joinedAt: teamMemberships.joinedAt,
      status: employees.status,
    })
    .from(teamMemberships)
    .innerJoin(employees, eq(employees.id, teamMemberships.employeeId))
    .where(and(eq(teamMemberships.teamId, teamId), isNull(teamMemberships.leftAt)))
    .orderBy(sql`${teamMemberships.isLead} desc`, asc(employees.displayName));
  return { ...t.team, typeName: t.typeName, members: members.map(({ photoFileId, ...m }) => ({ ...m, photoUrl: photoUrl(photoFileId) })) };
}

// ------------------------------------------------------------------ team types (ORG-02)

export async function createTeamType(actor: Actor, raw: z.input<typeof teamTypeSchema>) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  const input = teamTypeSchema.parse(raw);
  return db.transaction(async (tx) => {
    const slug = slugify(input.name);
    const [dupe] = await tx.select({ id: teamTypes.id }).from(teamTypes).where(sql`lower(${teamTypes.name}) = lower(${input.name}) or ${teamTypes.slug} = ${slug}`);
    if (dupe) throw new ConflictError("A team type with that name already exists.");
    const [row] = await tx.insert(teamTypes).values({ name: input.name, slug, description: input.description ?? null }).returning();
    await audit(actor, "team_type.create", { type: "team_type", id: row.id }, { name: row.name }, { tx });
    return row;
  });
}

export async function updateTeamType(actor: Actor, id: string, raw: z.input<typeof teamTypeSchema>) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  const input = teamTypeSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: teamTypes.id }).from(teamTypes).where(and(sql`lower(${teamTypes.name}) = lower(${input.name})`, ne(teamTypes.id, id)));
    if (dupe) throw new ConflictError("A team type with that name already exists.");
    const [row] = await tx.update(teamTypes).set({ name: input.name, description: input.description ?? null }).where(eq(teamTypes.id, id)).returning();
    if (!row) throw new NotFoundError();
    await audit(actor, "team_type.update", { type: "team_type", id }, { fields: ["name", "description"] }, { tx });
  });
}

export async function deleteTeamType(actor: Actor, id: string) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(teams).where(eq(teams.teamTypeId, id));
    if ((r?.n ?? 0) > 0) throw new DomainError("Teams still use this type. Move or archive them first.");
    await tx.delete(teamTypes).where(eq(teamTypes.id, id));
    await audit(actor, "team_type.delete", { type: "team_type", id }, {}, { tx });
  });
}

// ------------------------------------------------------------------ teams (ORG-02/03)

async function uniqueTeamSlug(name: string, excludeId?: string) {
  const base = slugify(name);
  let slug = base;
  for (let i = 2; i < 50; i++) {
    const [hit] = await db.select({ id: teams.id }).from(teams).where(excludeId ? and(eq(teams.slug, slug), ne(teams.id, excludeId)) : eq(teams.slug, slug));
    if (!hit) return slug;
    slug = `${base}-${i}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export async function createTeam(actor: Actor, raw: z.input<typeof teamSchema>) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  const input = teamSchema.parse(raw);
  const slug = await uniqueTeamSlug(input.name);
  return db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: teams.id }).from(teams).where(sql`lower(${teams.name}) = lower(${input.name})`);
    if (dupe) throw new ConflictError("A team with that name already exists.");
    const [type] = await tx.select({ id: teamTypes.id }).from(teamTypes).where(eq(teamTypes.id, input.teamTypeId));
    if (!type) throw new DomainError("Pick a team type.", { teamTypeId: ["Unknown team type"] });
    const [row] = await tx.insert(teams).values({ name: input.name, slug, teamTypeId: input.teamTypeId, description: input.description ?? null }).returning();
    await audit(actor, "team.create", { type: "team", id: row.id }, { name: row.name }, { tx });
    await publish(tx, channels.org, { type: "teams.updated", id: row.id });
    return row;
  });
}

export async function updateTeam(actor: Actor, teamId: string, raw: z.input<typeof teamSchema>) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  const input = teamSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: teams.id }).from(teams).where(and(sql`lower(${teams.name}) = lower(${input.name})`, ne(teams.id, teamId)));
    if (dupe) throw new ConflictError("A team with that name already exists.");
    const [row] = await tx.update(teams).set({ name: input.name, teamTypeId: input.teamTypeId, description: input.description ?? null }).where(eq(teams.id, teamId)).returning();
    if (!row) throw new NotFoundError("Team not found.");
    await audit(actor, "team.update", { type: "team", id: teamId }, { fields: ["name", "teamTypeId", "description"] }, { tx });
    await publish(tx, channels.org, { type: "teams.updated", id: teamId });
  });
}

export async function setTeamArchived(actor: Actor, teamId: string, archived: boolean) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.update(teams).set({ archivedAt: archived ? new Date() : null }).where(eq(teams.id, teamId)).returning();
    if (!row) throw new NotFoundError("Team not found.");
    if (archived) {
      // Archived teams cannot be anyone's primary team.
      await tx.update(teamMemberships).set({ isPrimary: false }).where(and(eq(teamMemberships.teamId, teamId), isNull(teamMemberships.leftAt)));
    }
    await audit(actor, archived ? "team.archive" : "team.restore", { type: "team", id: teamId }, {}, { tx });
    await publish(tx, channels.org, { type: "teams.updated", id: teamId });
  });
}

/** Add a member (ORG-03). Making it primary moves the employee's primary flag here. */
export async function addTeamMember(actor: Actor, input: { teamId: string; employeeId: string; isLead?: boolean; isPrimary?: boolean }) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  return db.transaction(async (tx) => {
    const [team] = await tx.select().from(teams).where(eq(teams.id, input.teamId));
    if (!team || team.archivedAt) throw new NotFoundError("Team not found.");
    const [emp] = await tx.select({ id: employees.id, status: employees.status, name: employees.displayName }).from(employees).where(eq(employees.id, input.employeeId));
    if (!emp || emp.status !== "active") throw new DomainError("Only active employees can join teams.");
    const [existing] = await tx
      .select({ id: teamMemberships.id })
      .from(teamMemberships)
      .where(and(eq(teamMemberships.teamId, team.id), eq(teamMemberships.employeeId, emp.id), isNull(teamMemberships.leftAt)));
    if (existing) throw new ConflictError(`${emp.name} is already on ${team.name}.`);
    const [hasPrimary] = await tx
      .select({ id: teamMemberships.id })
      .from(teamMemberships)
      .where(and(eq(teamMemberships.employeeId, emp.id), eq(teamMemberships.isPrimary, true), isNull(teamMemberships.leftAt)));
    const isPrimary = input.isPrimary ?? !hasPrimary;
    if (isPrimary && hasPrimary) await tx.update(teamMemberships).set({ isPrimary: false }).where(eq(teamMemberships.id, hasPrimary.id));
    const [row] = await tx.insert(teamMemberships).values({ teamId: team.id, employeeId: emp.id, isLead: input.isLead ?? false, isPrimary }).returning();
    await audit(actor, "team.member.add", { type: "team", id: team.id }, { employeeId: emp.id, isLead: row.isLead, isPrimary }, { tx });
    await notify(
      {
        to: [emp.id],
        type: "org.team.added",
        title: `You joined ${team.name}${row.isLead ? " as a team lead" : ""}`,
        href: `/teams/${team.id}`,
        entity: { type: "team", id: team.id },
        actorId: actor.employeeId,
      },
      tx,
    );
    await publish(tx, channels.org, { type: "teams.updated", id: team.id });
    return row;
  });
}

export async function removeTeamMember(actor: Actor, membershipId: string) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [m] = await tx.select().from(teamMemberships).where(eq(teamMemberships.id, membershipId)).for("update");
    if (!m || m.leftAt) throw new NotFoundError("Membership not found.");
    await tx.update(teamMemberships).set({ leftAt: new Date(), isPrimary: false, isLead: false }).where(eq(teamMemberships.id, m.id));
    // Keep one primary team when the employee is still on others.
    if (m.isPrimary) {
      const [next] = await tx
        .select({ id: teamMemberships.id })
        .from(teamMemberships)
        .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
        .where(and(eq(teamMemberships.employeeId, m.employeeId), isNull(teamMemberships.leftAt), isNull(teams.archivedAt)))
        .orderBy(asc(teamMemberships.joinedAt))
        .limit(1);
      if (next) await tx.update(teamMemberships).set({ isPrimary: true }).where(eq(teamMemberships.id, next.id));
    }
    await audit(actor, "team.member.remove", { type: "team", id: m.teamId }, { employeeId: m.employeeId, wasLead: m.isLead }, { tx });
    await publish(tx, channels.org, { type: "teams.updated", id: m.teamId });
  });
}

export async function setTeamLead(actor: Actor, membershipId: string, isLead: boolean) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [m] = await tx.select().from(teamMemberships).where(eq(teamMemberships.id, membershipId));
    if (!m || m.leftAt) throw new NotFoundError("Membership not found.");
    if (m.isLead === isLead) return;
    await tx.update(teamMemberships).set({ isLead }).where(eq(teamMemberships.id, m.id));
    await audit(actor, isLead ? "team.lead.assign" : "team.lead.remove", { type: "team", id: m.teamId }, { employeeId: m.employeeId }, { tx, sensitive: true });
    if (isLead) {
      const [team] = await tx.select({ name: teams.name }).from(teams).where(eq(teams.id, m.teamId));
      await notify(
        {
          to: [m.employeeId],
          type: "org.team.added",
          title: `You’re now a lead of ${team?.name ?? "a team"}`,
          body: "Team approvals and reviews for this team will come to you.",
          href: `/teams/${m.teamId}`,
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    await publish(tx, channels.org, { type: "teams.updated", id: m.teamId });
  });
}

export async function setPrimaryTeam(actor: Actor, membershipId: string) {
  authorize(actor, "teams.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [m] = await tx.select().from(teamMemberships).where(eq(teamMemberships.id, membershipId));
    if (!m || m.leftAt) throw new NotFoundError("Membership not found.");
    if (m.isPrimary) return;
    await tx
      .update(teamMemberships)
      .set({ isPrimary: false })
      .where(and(eq(teamMemberships.employeeId, m.employeeId), eq(teamMemberships.isPrimary, true), isNull(teamMemberships.leftAt)));
    await tx.update(teamMemberships).set({ isPrimary: true }).where(eq(teamMemberships.id, m.id));
    await audit(actor, "team.primary.set", { type: "employee", id: m.employeeId }, { teamId: m.teamId }, { tx });
    await publish(tx, channels.org, { type: "teams.updated", id: m.teamId });
  });
}
