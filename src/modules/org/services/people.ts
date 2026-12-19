import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { shiftHoursFor } from "@/modules/attendance/public";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz/policy";
import { ROLE_RANK, type Role } from "@/platform/authz/permissions";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { publish, channels } from "@/platform/realtime/publish";
import { IMAGE_TYPES, storeFile } from "@/platform/storage";
import { createApprovalRequest, employeesWithPermission, findPendingRequestForSubject } from "@/platform/approvals";
import { approvalRequests } from "@/platform/approvals/schema";
import { normalizeEmail, emailDomain } from "@/platform/auth/gate";
import { todayIn } from "@/platform/time";
import type { Actor } from "@/platform/authz/actor";
import {
  clearPrimaryGoogleBinding,
  deactivateEmployee,
  provisionUserForEmployee,
  reactivateEmployee,
  revokeAllSessions,
} from "@/modules/identity/service";
import { users } from "@/modules/identity/schema";
import { loadCompanySettings } from "@/modules/settings/service";
import { allowedEmails, employeeWorkSchedules, employees, teamMemberships, teams } from "../schema";
import {
  FIELD_LABELS,
  REQUESTABLE_FIELD_KEYS,
  type RequestableField,
  createEmployeeSchema,
  employeeRecordSchema,
  profileFieldsSchema,
  workScheduleSchema,
} from "../fields";
import { assertCanManagePerson, changedFields, photoUrl, teamsByEmployee } from "./shared";
import { assertOwnerRules, getOwnerEmployeeId } from "@/platform/authz/owner";
import { assertCanAssignRole, assertCanControlSignIn, assertOutranks } from "@/platform/authz/escalation";
import { deriveDisplayName, legalFullName } from "../names";
import { canSeeLegalName, legalNameSql } from "../legal-name";
import { startChecklist } from "./checklists";
import type { z } from "zod";

export type EmployeeRow = typeof employees.$inferSelect;

// ------------------------------------------------------------------ admin list (ORG-01)

export interface PeopleListRow {
  id: string;
  code: string;
  /** Work name (display name). */
  name: string;
  /** Legal full name (people.manage only; this list requires it). */
  legalName: string;
  /** Set when the person works under a pseudonym. */
  workName: string | null;
  legalNameNeedsReview: boolean;
  isOwner: boolean;
  email: string;
  designation: string;
  department: string;
  role: Role;
  status: "active" | "inactive" | "archived";
  employmentType: string;
  timezone: string;
  photoUrl: string | null;
  dateOfJoining: string;
  managerName: string | null;
  teams: { id: string; name: string; isPrimary: boolean; isLead: boolean }[];
  openChecklists: { kind: "onboarding" | "offboarding"; done: number; total: number }[];
}

export async function listPeople(actor: Actor, opts: { status?: "active" | "inactive" | "archived" | "all" } = {}): Promise<PeopleListRow[]> {
  authorize(actor, "people.manage");
  // Self-join on an alias: an interpolated outer column in a correlated subquery renders
  // unqualified in a single-table select and binds to the inner table (always null).
  const mgr = alias(employees, "mgr");
  const rows = await db
    .select({
      id: employees.id,
      code: employees.employeeCode,
      name: employees.displayName,
      legalName: legalNameSql(),
      workName: employees.workName,
      legalNameNeedsReview: employees.legalNameNeedsReview,
      email: employees.workEmail,
      designation: employees.designation,
      department: employees.department,
      role: employees.role,
      status: employees.status,
      employmentType: employees.employmentType,
      timezone: employees.timezone,
      photoFileId: employees.photoFileId,
      dateOfJoining: employees.dateOfJoining,
      managerName: mgr.displayName,
    })
    .from(employees)
    .leftJoin(mgr, eq(mgr.id, employees.reportingManagerId))
    .where(opts.status && opts.status !== "all" ? eq(employees.status, opts.status) : undefined)
    .orderBy(asc(employees.employeeCode));
  const ids = rows.map((r) => r.id);
  const [tags, checklists, ownerId] = await Promise.all([
    teamsByEmployee(db, ids),
    ids.length
      ? db.execute<{ employee_id: string; kind: "onboarding" | "offboarding"; done: number; total: number }>(sql`
          SELECT c.employee_id, c.kind, count(i.*) FILTER (WHERE i.completed_at IS NOT NULL)::int AS done, count(i.*)::int AS total
          FROM employee_checklists c LEFT JOIN employee_checklist_items i ON i.checklist_id = c.id
          WHERE c.status = 'open' GROUP BY c.id, c.employee_id, c.kind`)
      : Promise.resolve({ rows: [] as { employee_id: string; kind: "onboarding" | "offboarding"; done: number; total: number }[] }),
    getOwnerEmployeeId(),
  ]);
  const byEmp = new Map<string, PeopleListRow["openChecklists"]>();
  for (const c of checklists.rows) byEmp.set(c.employee_id, [...(byEmp.get(c.employee_id) ?? []), { kind: c.kind, done: c.done, total: c.total }]);
  return rows.map(({ photoFileId, ...r }) => ({
    ...r,
    role: r.role as Role,
    isOwner: r.id === ownerId,
    photoUrl: photoUrl(photoFileId),
    teams: (tags.get(r.id) ?? []).map(({ id, name, isPrimary, isLead }) => ({ id, name, isPrimary, isLead })),
    openChecklists: byEmp.get(r.id) ?? [],
  }));
}

/** Lightweight active-employee options for pickers (any signed-in user with people.read). */
export async function listEmployeeOptions(actor: Actor, opts: { includeInactive?: boolean } = {}) {
  authorize(actor, "people.read");
  const rows = await db
    .select({
      id: employees.id,
      name: employees.displayName,
      code: employees.employeeCode,
      designation: employees.designation,
      status: employees.status,
      photoFileId: employees.photoFileId,
    })
    .from(employees)
    .where(opts.includeInactive && can(actor, "people.manage") ? ne(employees.status, "archived") : eq(employees.status, "active"))
    .orderBy(asc(employees.displayName));
  return rows.map(({ photoFileId, ...r }) => ({ ...r, photoUrl: photoUrl(photoFileId) }));
}

// ------------------------------------------------------------------ full record (admin or self)

export async function getEmployeeRecord(actor: Actor, employeeId: string) {
  const isSelf = employeeId === actor.employeeId;
  if (!isSelf) authorize(actor, "people.manage");
  const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId));
  if (!emp) throw new NotFoundError("Employee not found.");
  const [[schedule], tags, manager, reports, alternates, settings, ownerId, hours] = await Promise.all([
    db.select().from(employeeWorkSchedules).where(eq(employeeWorkSchedules.employeeId, emp.id)),
    teamsByEmployee(db, [emp.id]),
    emp.reportingManagerId
      ? db
          .select({ id: employees.id, name: employees.displayName, designation: employees.designation, photoFileId: employees.photoFileId })
          .from(employees)
          .where(eq(employees.id, emp.reportingManagerId))
      : Promise.resolve([]),
    db
      .select({ id: employees.id, name: employees.displayName, designation: employees.designation, photoFileId: employees.photoFileId })
      .from(employees)
      .where(and(eq(employees.reportingManagerId, emp.id), eq(employees.status, "active")))
      .orderBy(asc(employees.displayName)),
    can(actor, "people.manage")
      ? db.select().from(allowedEmails).where(eq(allowedEmails.employeeId, emp.id)).orderBy(desc(allowedEmails.createdAt))
      : Promise.resolve([]),
    loadCompanySettings(),
    getOwnerEmployeeId(),
    shiftHoursFor([emp.id]),
  ]);
  // Never ship ciphertext to the UI; payout is summarized separately (ORG-09).
  const { bankAccountEnc: _enc, ...safe } = emp;
  return {
    // Legal name: this record is only readable by the person themself or people.manage
    // holders, both of whom may see it (BUILD-CONTRACT §9).
    employee: {
      ...safe,
      legalName: legalFullName(emp),
      role: emp.role as Role,
      photoUrl: photoUrl(emp.photoFileId),
      hasAccountNumber: Boolean(emp.bankAccountEnc),
    },
    isOwner: emp.id === ownerId,
    ownerEmployeeId: ownerId,
    /** Working hours from the attendance shift: what clock-in and lateness are judged against. */
    hours: hours.get(emp.id) ?? null,
    schedule: schedule ?? {
      employeeId: emp.id,
      startTime: settings.defaultWorkStart,
      endTime: settings.defaultWorkEnd,
      workDays: settings.workWeek,
      note: null,
      lastWorkingDate: null,
      createdAt: emp.createdAt,
      updatedAt: emp.updatedAt,
    },
    teams: tags.get(emp.id) ?? [],
    manager: manager[0] ? { ...manager[0], photoUrl: photoUrl(manager[0].photoFileId) } : null,
    reports: reports.map((r) => ({ ...r, photoUrl: photoUrl(r.photoFileId) })),
    alternateEmails: alternates,
    selfEditableFields: settings.selfEditableFields,
    isSelf,
  };
}

// ------------------------------------------------------------------ create / update (ORG-01)

async function nextEmployeeCode(conn: DbOrTx): Promise<string> {
  const [r] = await conn.execute<{ n: number | null }>(
    sql`SELECT max((regexp_match(employee_code, '^EMP-(\\d+)$'))[1]::int) AS n FROM employees`,
  ).then((x) => x.rows);
  return `EMP-${String((r?.n ?? 0) + 1).padStart(3, "0")}`;
}

function assertRoleAssignable(actor: Actor, role: Role) {
  if (role === "employee") return;
  authorize(actor, "roles.manage", undefined, "You need access-management rights to assign that role.");
  if (role === "super_admin" && actor.role !== "super_admin") throw new ForbiddenError("Only a Super Admin can assign Super Admin.");
  if (actor.role !== "super_admin" && ROLE_RANK[role] >= ROLE_RANK[actor.role]) throw new ForbiddenError("You can only assign roles below your own.");
  // RBAC-03: never hand out (e.g. pricing.view via the Manager role) access the actor lacks.
  assertCanAssignRole(actor, role);
}

async function assertManagerValid(conn: DbOrTx, managerId: string | null | undefined, selfId?: string) {
  if (!managerId) return;
  if (selfId && managerId === selfId) throw new DomainError("Someone cannot report to themselves.", { reportingManagerId: ["Pick a different person"] });
  const [m] = await conn.select({ id: employees.id, status: employees.status }).from(employees).where(eq(employees.id, managerId));
  if (!m || m.status !== "active") throw new DomainError("The reporting manager must be an active employee.", { reportingManagerId: ["Pick an active employee"] });
  if (selfId) {
    // Reject cycles: the new manager may not be inside this employee's reporting subtree.
    const cyc = await conn.execute<{ id: string }>(sql`
      WITH RECURSIVE sub AS (
        SELECT id FROM employees WHERE reporting_manager_id = ${selfId}
        UNION SELECT e.id FROM employees e JOIN sub s ON e.reporting_manager_id = s.id
      ) SELECT id FROM sub WHERE id = ${managerId} LIMIT 1`);
    if (cyc.rows.length) throw new DomainError("That would create a reporting loop.", { reportingManagerId: ["This person already reports up to them"] });
  }
}

export async function createEmployee(actor: Actor, raw: z.input<typeof createEmployeeSchema>) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = createEmployeeSchema.parse(raw);
  const role = input.role as Role;
  assertRoleAssignable(actor, role);
  const settings = await loadCompanySettings();
  const workEmail = normalizeEmail(input.workEmail);
  if (emailDomain(workEmail) !== settings.workspaceDomain) {
    throw new DomainError(`Work emails must be on ${settings.workspaceDomain}. Add personal Google accounts as alternate sign-in emails after creating the record.`, {
      workEmail: [`Use an @${settings.workspaceDomain} address`],
    });
  }
  const created = await db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.workEmail, workEmail));
    if (dupe) throw new ConflictError("Someone already has that work email.");
    await assertManagerValid(tx, input.reportingManagerId);
    if (input.employeeCode) {
      const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, input.employeeCode));
      if (taken) throw new ConflictError(`${input.employeeCode} is already used.`);
    }
    const code = input.employeeCode ?? (await nextEmployeeCode(tx));
    const [row] = await tx
      .insert(employees)
      .values({
        employeeCode: code,
        firstName: input.firstName,
        lastName: input.lastName,
        workName: input.workName ?? null,
        displayName: deriveDisplayName({ firstName: input.firstName, lastName: input.lastName, workName: input.workName }),
        legalNameNeedsReview: input.legalNameVerified === false,
        workEmail,
        personalEmail: input.personalEmail ?? null,
        phone: input.phone ?? null,
        designation: input.designation,
        department: input.department,
        employmentType: input.employmentType,
        workLocation: input.workLocation,
        city: input.city ?? null,
        country: input.country ?? null,
        dateOfJoining: input.dateOfJoining,
        dateOfBirth: input.dateOfBirth ?? null,
        timezone: input.timezone,
        reportingManagerId: input.reportingManagerId ?? null,
        role,
        address: input.address ?? null,
        emergencyContactName: input.emergencyContactName ?? null,
        emergencyContactPhone: input.emergencyContactPhone ?? null,
        emergencyContactRelation: input.emergencyContactRelation ?? null,
        bio: input.bio ?? null,
        pronouns: input.pronouns ?? null,
        quietHoursStart: settings.defaultQuietStart,
        quietHoursEnd: settings.defaultQuietEnd,
      })
      .returning();
    const schedule = input.schedule ?? { startTime: settings.defaultWorkStart, endTime: settings.defaultWorkEnd, workDays: settings.workWeek, note: null };
    await tx.insert(employeeWorkSchedules).values({ employeeId: row.id, ...schedule, note: schedule.note ?? null });
    await provisionUserForEmployee(tx, { id: row.id, workEmail: row.workEmail, displayName: row.displayName, userId: null });
    if (input.primaryTeamId) {
      const [team] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.id, input.primaryTeamId), isNull(teams.archivedAt)));
      if (!team) throw new DomainError("That team no longer exists.", { primaryTeamId: ["Pick another team"] });
      await tx.insert(teamMemberships).values({ teamId: team.id, employeeId: row.id, isPrimary: true });
    }
    await audit(actor, "employee.create", { type: "employee", id: row.id }, { code, role, fields: Object.keys(raw).filter((k) => k !== "schedule") }, { tx });
    if (role !== "employee") await audit(actor, "role.change", { type: "employee", id: row.id }, { from: null, to: role, reason: "Set at creation" }, { tx, sensitive: true });
    await publish(tx, channels.org, { type: "directory.updated", id: row.id });
    return row;
  });
  if (input.startOnboarding) {
    await startChecklist(actor, { employeeId: created.id, kind: "onboarding", templateId: input.onboardingTemplateId ?? null, anchorDate: input.dateOfJoining });
  }
  return { id: created.id, code: created.employeeCode };
}

export async function updateEmployee(actor: Actor, employeeId: string, raw: z.input<typeof employeeRecordSchema>) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = employeeRecordSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId)).for("update");
    if (!emp) throw new NotFoundError("Employee not found.");
    await assertCanManagePerson(tx, actor, emp);
    const workEmail = normalizeEmail(input.workEmail);
    if (workEmail !== emp.workEmail) {
      // The work email is the sign-in identity: changing it is an access change (§10), and
      // whoever controls the new address signs in as this person, so the actor must outrank
      // them and already hold all of their access.
      await assertOwnerRules(tx, actor, emp, "signin");
      await assertCanControlSignIn(tx, actor, emp);
      const settings = await loadCompanySettings();
      if (emailDomain(workEmail) !== settings.workspaceDomain) throw new DomainError(`Work emails must be on ${settings.workspaceDomain}.`, { workEmail: [`Use an @${settings.workspaceDomain} address`] });
      const [dupe] = await tx.select({ id: employees.id }).from(employees).where(and(eq(employees.workEmail, workEmail), ne(employees.id, emp.id)));
      if (dupe) throw new ConflictError("Someone already has that work email.");
    }
    if (input.reportingManagerId !== emp.reportingManagerId) await assertManagerValid(tx, input.reportingManagerId, emp.id);
    const legalChanged = input.firstName !== emp.firstName || input.lastName !== emp.lastName;
    let workName = input.workName === undefined ? emp.workName : input.workName;
    // Correcting a flagged placeholder legal name (bootstrap: the Google profile name) must not
    // turn the legal name into the visible name: keep the name they were known by as the work
    // name unless the People team set one explicitly (BUILD-CONTRACT §9).
    if (emp.legalNameNeedsReview && legalChanged && !workName?.trim() && !emp.workName) {
      const known = emp.displayName.replace(/\s+/g, " ").trim();
      if (known && known.toLowerCase() !== legalFullName(input).toLowerCase()) workName = known;
    }
    const patch = {
      firstName: input.firstName,
      lastName: input.lastName,
      workName,
      displayName: deriveDisplayName({ firstName: input.firstName, lastName: input.lastName, workName }),
      // Correcting the legal name (or confirming it) clears the "verify legal name" flag.
      legalNameNeedsReview: input.legalNameVerified || legalChanged ? false : emp.legalNameNeedsReview,
      workEmail,
      personalEmail: input.personalEmail ?? null,
      phone: input.phone ?? null,
      designation: input.designation,
      department: input.department,
      employmentType: input.employmentType,
      workLocation: input.workLocation,
      city: input.city ?? null,
      country: input.country ?? null,
      dateOfJoining: input.dateOfJoining,
      dateOfBirth: input.dateOfBirth ?? null,
      timezone: input.timezone,
      reportingManagerId: input.reportingManagerId ?? null,
      address: input.address ?? null,
      emergencyContactName: input.emergencyContactName ?? null,
      emergencyContactPhone: input.emergencyContactPhone ?? null,
      emergencyContactRelation: input.emergencyContactRelation ?? null,
      bio: input.bio ?? null,
      pronouns: input.pronouns ?? null,
    };
    const fields = changedFields(emp as unknown as Record<string, unknown>, patch);
    if (fields.length === 0) return { changed: [] as string[] };
    await tx.update(employees).set(patch).where(eq(employees.id, emp.id));
    let signIn: { sessionsRevoked: number; googleBindingsCleared: number } | null = null;
    if (fields.includes("workEmail") && emp.userId) {
      await tx.update(users).set({ email: workEmail }).where(eq(users.id, emp.userId));
      // AUTH-05: sessions opened with the old identity end now, and the old primary Google
      // binding is cleared so the new Workspace account binds on its next verified sign-in
      // (otherwise the gate refuses it with sub_mismatch). Alternate bindings are kept.
      signIn = { sessionsRevoked: await revokeAllSessions(tx, emp.userId), googleBindingsCleared: await clearPrimaryGoogleBinding(tx, emp.id, emp.userId) };
    }
    if (fields.includes("displayName") && emp.userId) {
      await tx.update(users).set({ name: patch.displayName }).where(eq(users.id, emp.userId));
    }
    await audit(actor, "employee.update", { type: "employee", id: emp.id }, { fields, ...(signIn ?? {}) }, { tx, sensitive: fields.includes("workEmail") });
    if (signIn) await publish(tx, `employee:${emp.id}`, { type: "session.revoked" });
    await publish(tx, channels.org, { type: "directory.updated", id: emp.id });
    return { changed: fields };
  });
}

export async function updateWorkSchedule(actor: Actor, employeeId: string, raw: z.input<typeof workScheduleSchema>) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = workScheduleSchema.parse(raw);
  const workDays = [...new Set(input.workDays)].sort((a, b) => a - b);
  await db.transaction(async (tx) => {
    const [emp] = await tx.select({ id: employees.id, role: employees.role }).from(employees).where(eq(employees.id, employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    await assertCanManagePerson(tx, actor, emp);
    await tx
      .insert(employeeWorkSchedules)
      .values({ employeeId, startTime: input.startTime, endTime: input.endTime, workDays, note: input.note ?? null })
      .onConflictDoUpdate({ target: employeeWorkSchedules.employeeId, set: { startTime: input.startTime, endTime: input.endTime, workDays, note: input.note ?? null } });
    await audit(actor, "employee.schedule.update", { type: "employee", id: employeeId }, { fields: ["startTime", "endTime", "workDays", "note"] }, { tx });
    await publish(tx, channels.org, { type: "directory.updated", id: employeeId });
  });
}

// ------------------------------------------------------------------ lifecycle

export async function deactivatePerson(actor: Actor, employeeId: string, reason: string) {
  if (reason.trim().length < 3) throw new DomainError("Say why access is being removed.", { reason: ["Required"] });
  const res = await deactivateEmployee(actor, employeeId, reason.trim());
  await publish(db, channels.org, { type: "directory.updated", id: employeeId });
  return res;
}

export async function reactivatePerson(actor: Actor, employeeId: string) {
  const [emp] = await db.select({ status: employees.status }).from(employees).where(eq(employees.id, employeeId));
  if (!emp) throw new NotFoundError("Employee not found.");
  if (emp.status === "archived") throw new DomainError("Restore the archived record before reactivating it.");
  await reactivateEmployee(actor, employeeId);
  await publish(db, channels.org, { type: "directory.updated", id: employeeId });
}

/** Archive a deactivated employee: hidden from lists, team memberships ended. Records are kept. */
export async function archivePerson(actor: Actor, employeeId: string, reason: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId)).for("update");
    if (!emp) throw new NotFoundError("Employee not found.");
    await assertCanManagePerson(tx, actor, emp);
    assertOutranks(actor, emp);
    if (emp.status === "active") throw new DomainError("Deactivate this person’s access before archiving the record.");
    if (emp.status === "archived") return;
    const now = new Date();
    await tx.update(employees).set({ status: "archived", archivedAt: now }).where(eq(employees.id, emp.id));
    const ended = await tx
      .update(teamMemberships)
      .set({ leftAt: now, isPrimary: false })
      .where(and(eq(teamMemberships.employeeId, emp.id), isNull(teamMemberships.leftAt)))
      .returning({ id: teamMemberships.id });
    await audit(actor, "employee.archive", { type: "employee", id: emp.id }, { reason, membershipsEnded: ended.length }, { tx });
    await publish(tx, channels.org, { type: "directory.updated", id: emp.id });
  });
}

export async function restorePerson(actor: Actor, employeeId: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    await assertCanManagePerson(tx, actor, emp);
    assertOutranks(actor, emp);
    await assertOwnerRules(tx, actor, emp, "reactivate");
    if (emp.status !== "archived") return;
    await tx.update(employees).set({ status: "inactive", archivedAt: null }).where(eq(employees.id, emp.id));
    await audit(actor, "employee.restore", { type: "employee", id: emp.id }, {}, { tx });
  });
}

// ------------------------------------------------------------------ self-service profile (ORG-06)

export async function updateOwnProfile(actor: Actor, raw: z.input<typeof profileFieldsSchema>) {
  assertWritable(actor);
  const input = profileFieldsSchema.parse(raw);
  const settings = await loadCompanySettings();
  // Legacy settings may still list "displayName" (now derived): it means the work name.
  const allowed = new Set(settings.selfEditableFields.map((f) => (f === "displayName" ? "workName" : f)));
  const attempted = Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined);
  const blocked = attempted.filter((k) => !allowed.has(k));
  if (blocked.length) {
    throw new ForbiddenError(`These fields are managed by the People team: ${blocked.map((k) => FIELD_LABELS[k] ?? k).join(", ")}. Request a change instead.`);
  }
  return db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, actor.employeeId)).for("update");
    if (!emp) throw new NotFoundError();
    const patch: Record<string, unknown> = {};
    for (const k of attempted) patch[k] = (input as Record<string, unknown>)[k] ?? null;
    if ("timezone" in patch && !patch.timezone) delete patch.timezone;
    if ("workName" in patch) patch.displayName = deriveDisplayName({ firstName: emp.firstName, lastName: emp.lastName, workName: patch.workName as string | null });
    const fields = changedFields(emp as unknown as Record<string, unknown>, patch);
    if (fields.length === 0) return { changed: [] as string[] };
    await tx.update(employees).set(patch).where(eq(employees.id, emp.id));
    if (fields.includes("displayName") && emp.userId) await tx.update(users).set({ name: String(patch.displayName) }).where(eq(users.id, emp.userId));
    await audit(actor, "profile.update", { type: "employee", id: emp.id }, { fields }, { tx });
    await publish(tx, channels.org, { type: "directory.updated", id: emp.id });
    return { changed: fields };
  });
}

/** Profile photo: the employee or the People team (ORG-06). Images only, ≤ 5 MB. */
export async function setProfilePhoto(actor: Actor, employeeId: string, file: { filename: string; body: Buffer }) {
  assertWritable(actor);
  if (employeeId !== actor.employeeId) authorize(actor, "people.manage");
  return db.transaction(async (tx) => {
    const [emp] = await tx.select({ id: employees.id, role: employees.role }).from(employees).where(eq(employees.id, employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    if (employeeId !== actor.employeeId) await assertCanManagePerson(tx, actor, emp);
    const stored = await storeFile(actor, {
      ownerKind: "employee.photo",
      ownerId: employeeId,
      filename: file.filename,
      body: file.body,
      allowedTypes: IMAGE_TYPES,
      maxBytes: 5 * 1024 * 1024,
      tx,
    });
    await tx.update(employees).set({ photoFileId: stored.id }).where(eq(employees.id, employeeId));
    await audit(actor, "profile.photo.update", { type: "employee", id: employeeId }, { fileId: stored.id }, { tx });
    await publish(tx, channels.org, { type: "directory.updated", id: employeeId });
    return { url: photoUrl(stored.id)! };
  });
}

export async function removeProfilePhoto(actor: Actor, employeeId: string) {
  assertWritable(actor);
  if (employeeId !== actor.employeeId) authorize(actor, "people.manage");
  await db.transaction(async (tx) => {
    await tx.update(employees).set({ photoFileId: null }).where(eq(employees.id, employeeId));
    await audit(actor, "profile.photo.remove", { type: "employee", id: employeeId }, {}, { tx });
    await publish(tx, channels.org, { type: "directory.updated", id: employeeId });
  });
}

// ------------------------------------------------------------------ profile change requests (approval type)

export const PROFILE_CHANGE_TYPE = "org.profile_change";

export async function requestProfileChange(actor: Actor, input: { changes: Partial<Record<RequestableField, string | null>>; reason: string }) {
  assertWritable(actor);
  const keys = Object.keys(input.changes).filter((k): k is RequestableField => (REQUESTABLE_FIELD_KEYS as readonly string[]).includes(k));
  if (keys.length === 0) throw new DomainError("Pick at least one field to change.");
  if (input.reason.trim().length < 5) throw new DomainError("Tell the People team why this should change.", { reason: ["At least a few words"] });
  const validated: Record<string, string | null> = {};
  const parsedProfile = profileFieldsSchema.partial().safeParse(Object.fromEntries(keys.filter((k) => k in profileFieldsSchema.shape).map((k) => [k, input.changes[k] ?? ""])));
  if (!parsedProfile.success) throw parsedProfile.error;
  for (const k of keys) {
    const v = (parsedProfile.data as Record<string, unknown>)[k] ?? input.changes[k];
    const s = typeof v === "string" ? v.trim() : null;
    if ((k === "firstName" || k === "lastName" || k === "designation" || k === "department") && (!s || s.length < 1)) {
      throw new DomainError(`${FIELD_LABELS[k]} can’t be empty.`, { [k]: ["Required"] });
    }
    validated[k] = s && s.length ? s.slice(0, 300) : null;
  }
  return db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, actor.employeeId));
    if (!emp) throw new NotFoundError();
    const existing = await findPendingRequestForSubject(tx, PROFILE_CHANGE_TYPE, emp.id);
    if (existing) throw new ConflictError("You already have a profile change waiting for review. Cancel it first to send a new one.");
    const previous: Record<string, unknown> = {};
    for (const k of keys) previous[k] = (emp as unknown as Record<string, unknown>)[k] ?? null;
    const changedKeys = keys.filter((k) => (validated[k] ?? null) !== (previous[k] ?? null));
    if (changedKeys.length === 0) throw new DomainError("Those values already match your profile.");
    const approvers = await employeesWithPermission("people.manage", tx, { excludeId: emp.id });
    const req = await createApprovalRequest(tx, {
      type: PROFILE_CHANGE_TYPE,
      subjectType: "employee",
      subjectId: emp.id,
      requesterId: emp.id,
      title: `Profile change for ${emp.displayName}`,
      summary: changedKeys.map((k) => FIELD_LABELS[k] ?? k).join(", "),
      href: `/approvals`,
      data: {
        changes: Object.fromEntries(changedKeys.map((k) => [k, validated[k]])),
        previous: Object.fromEntries(changedKeys.map((k) => [k, previous[k]])),
        reason: input.reason.trim(),
      },
      steps: [{ label: "People team", approverIds: approvers }],
    });
    await audit(actor, "profile.change.request", { type: "employee", id: emp.id }, { fields: changedKeys, requestId: req.id }, { tx });
    return { requestId: req.id };
  });
}

/** Applied inside the approvals kernel transaction when a profile change is approved. */
export async function applyProfileChange(tx: DbOrTx, employeeId: string, changes: Record<string, unknown>, actor: Actor) {
  const keys = Object.keys(changes).filter((k) => (REQUESTABLE_FIELD_KEYS as readonly string[]).includes(k) || k === "displayName");
  if (keys.length === 0) return;
  const patch: Record<string, unknown> = {};
  for (const k of keys) patch[k] = changes[k] ?? null;
  for (const k of ["firstName", "lastName", "designation", "department", "timezone"]) {
    if (k in patch && !patch[k]) delete patch[k];
  }
  // Legacy requests may carry "displayName": it is derived now, so read it as the work name.
  if ("displayName" in patch) {
    if (!("workName" in patch)) patch.workName = patch.displayName || null;
    delete patch.displayName;
  }
  if (Object.keys(patch).length === 0) return;
  const [emp] = await tx
    .select({ userId: employees.userId, firstName: employees.firstName, lastName: employees.lastName, workName: employees.workName })
    .from(employees)
    .where(eq(employees.id, employeeId));
  if (emp && ("firstName" in patch || "lastName" in patch || "workName" in patch)) {
    patch.displayName = deriveDisplayName({
      firstName: (patch.firstName as string | undefined) ?? emp.firstName,
      lastName: (patch.lastName as string | undefined) ?? emp.lastName,
      workName: "workName" in patch ? (patch.workName as string | null) : emp.workName,
    });
    if ("firstName" in patch || "lastName" in patch) patch.legalNameNeedsReview = false;
  }
  await tx.update(employees).set(patch).where(eq(employees.id, employeeId));
  if (patch.displayName && emp?.userId) await tx.update(users).set({ name: String(patch.displayName) }).where(eq(users.id, emp.userId));
  await audit(actor, "employee.update", { type: "employee", id: employeeId }, { fields: Object.keys(patch), via: PROFILE_CHANGE_TYPE }, { tx });
  await publish(tx, channels.org, { type: "directory.updated", id: employeeId });
}

export async function listMyProfileChangeRequests(actor: Actor) {
  return db
    .select({ id: approvalRequests.id, status: approvalRequests.status, createdAt: approvalRequests.createdAt, decidedAt: approvalRequests.decidedAt, data: approvalRequests.data })
    .from(approvalRequests)
    .where(and(eq(approvalRequests.type, PROFILE_CHANGE_TYPE), eq(approvalRequests.requesterId, actor.employeeId)))
    .orderBy(desc(approvalRequests.createdAt))
    .limit(10);
}

// ------------------------------------------------------------------ quiet hours (PLAT-02)

export async function updateQuietHours(actor: Actor, input: { start: string | null; end: string | null }) {
  assertWritable(actor);
  const re = /^([01]\d|2[0-3]):[0-5]\d$/;
  if ((input.start && !re.test(input.start)) || (input.end && !re.test(input.end))) throw new DomainError("Use 24-hour times like 21:00.");
  if (Boolean(input.start) !== Boolean(input.end)) throw new DomainError("Set both a start and an end, or turn quiet hours off.");
  await db.transaction(async (tx) => {
    await tx.update(employees).set({ quietHoursStart: input.start, quietHoursEnd: input.end }).where(eq(employees.id, actor.employeeId));
    await audit(actor, "notifications.quiet_hours.update", { type: "employee", id: actor.employeeId }, { enabled: Boolean(input.start) }, { tx });
  });
}

export async function getQuietHours(actor: Actor) {
  const [e] = await db
    .select({ start: employees.quietHoursStart, end: employees.quietHoursEnd, timezone: employees.timezone })
    .from(employees)
    .where(eq(employees.id, actor.employeeId));
  return e ?? { start: null, end: null, timezone: actor.timezone };
}

// ------------------------------------------------------------------ search helper for admin pages

export async function searchEmployees(actor: Actor, q: string, limit = 10) {
  authorize(actor, "people.read");
  const like = `%${q.replace(/[%_]/g, "").trim()}%`;
  // Legal names are matched only for actors allowed to see them (BUILD-CONTRACT §9);
  // everyone else searches work names, so a pseudonym never confirms a legal name.
  const legalMatch = canSeeLegalName(actor) ? [ilike(legalNameSql(), like)] : [];
  return db
    .select({ id: employees.id, name: employees.displayName, code: employees.employeeCode, designation: employees.designation, role: employees.role })
    .from(employees)
    .where(and(eq(employees.status, "active"), or(ilike(employees.displayName, like), ilike(employees.employeeCode, like), ilike(employees.workEmail, like), ...legalMatch)))
    .orderBy(asc(employees.displayName))
    .limit(limit);
}

export async function employeeNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, unique));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export function todayForActor(actor: Actor) {
  return todayIn(actor.timezone);
}
