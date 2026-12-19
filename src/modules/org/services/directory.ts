import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { authorize } from "@/platform/authz/policy";
import { NotFoundError } from "@/platform/errors";
import type { Actor } from "@/platform/authz/actor";
import { employeeWorkSchedules, employees } from "../schema";
import { presenceAvailable, presenceFor, type PresenceView } from "../presence-adapter";
import { buildOrgTree, type OrgNodeInput } from "../org-tree";
import { photoUrl, teamsByEmployee, type TeamTag } from "./shared";
import { shiftHoursFor, type ShiftHours } from "@/modules/attendance/public";

export interface DirectoryEntry {
  id: string;
  name: string;
  code: string;
  designation: string;
  department: string;
  email: string;
  phone: string | null;
  city: string | null;
  country: string | null;
  timezone: string;
  pronouns: string | null;
  photoUrl: string | null;
  teams: TeamTag[];
  /** Working hours from the attendance shift (single source of truth), in `workTimezone`. */
  workStart: string | null;
  workEnd: string | null;
  workDays: number[] | null;
  workTimezone: string;
  shiftName: string | null;
  presence: PresenceView | null;
}

/** Directory (ORG-04): every active colleague, with teams, zone, hours and presence. */
export async function listDirectory(actor: Actor): Promise<{ entries: DirectoryEntry[]; presenceWired: boolean }> {
  authorize(actor, "people.read");
  const rows = await db
    .select({
      id: employees.id,
      name: employees.displayName,
      code: employees.employeeCode,
      designation: employees.designation,
      department: employees.department,
      email: employees.workEmail,
      phone: employees.phone,
      city: employees.city,
      country: employees.country,
      timezone: employees.timezone,
      pronouns: employees.pronouns,
      photoFileId: employees.photoFileId,
      workStart: employeeWorkSchedules.startTime,
      workEnd: employeeWorkSchedules.endTime,
      workDays: employeeWorkSchedules.workDays,
    })
    .from(employees)
    .leftJoin(employeeWorkSchedules, eq(employeeWorkSchedules.employeeId, employees.id))
    .where(eq(employees.status, "active"))
    .orderBy(asc(employees.displayName));
  const ids = rows.map((r) => r.id);
  const [tags, presence, hours] = await Promise.all([teamsByEmployee(db, ids), presenceFor(actor, ids), shiftHoursFor(ids)]);
  return {
    presenceWired: presenceAvailable(),
    entries: rows.map(({ photoFileId, ...r }) => {
      const h = hours.get(r.id);
      return {
        ...r,
        // The attendance shift drives clock-in, lateness, EOD timing and Working now; the
        // directory shows the same hours (the org schedule is only a fallback).
        workStart: h?.start ?? r.workStart,
        workEnd: h?.end ?? r.workEnd,
        workDays: h?.days ?? r.workDays,
        workTimezone: h?.timezone ?? r.timezone,
        shiftName: h?.name ?? null,
        photoUrl: photoUrl(photoFileId),
        teams: tags.get(r.id) ?? [],
        presence: presence.get(r.id) ?? null,
      };
    }),
  };
}

/** Presence only (polled/refreshed by the directory on realtime presence events). */
export async function directoryPresence(actor: Actor, ids: string[]) {
  authorize(actor, "people.read");
  const map = await presenceFor(actor, ids.slice(0, 500));
  return Object.fromEntries(map);
}

/** A colleague's public profile (ORG-04/05): no payout, documents or private contact data. */
export async function getDirectoryProfile(actor: Actor, employeeId: string) {
  authorize(actor, "people.read");
  const [emp] = await db
    .select({
      id: employees.id,
      name: employees.displayName,
      code: employees.employeeCode,
      designation: employees.designation,
      department: employees.department,
      email: employees.workEmail,
      phone: employees.phone,
      city: employees.city,
      country: employees.country,
      timezone: employees.timezone,
      pronouns: employees.pronouns,
      bio: employees.bio,
      photoFileId: employees.photoFileId,
      dateOfJoining: employees.dateOfJoining,
      employmentType: employees.employmentType,
      workLocation: employees.workLocation,
      status: employees.status,
      managerId: employees.reportingManagerId,
    })
    .from(employees)
    .where(eq(employees.id, employeeId));
  if (!emp || emp.status !== "active") throw new NotFoundError("This person isn’t in the directory.");
  const [[schedule], tags, manager, reports, presence, hours] = await Promise.all([
    db.select().from(employeeWorkSchedules).where(eq(employeeWorkSchedules.employeeId, emp.id)),
    teamsByEmployee(db, [emp.id]),
    emp.managerId
      ? db
          .select({ id: employees.id, name: employees.displayName, designation: employees.designation, photoFileId: employees.photoFileId })
          .from(employees)
          .where(and(eq(employees.id, emp.managerId), eq(employees.status, "active")))
      : Promise.resolve([]),
    db
      .select({ id: employees.id, name: employees.displayName, designation: employees.designation, photoFileId: employees.photoFileId })
      .from(employees)
      .where(and(eq(employees.reportingManagerId, emp.id), eq(employees.status, "active")))
      .orderBy(asc(employees.displayName)),
    presenceFor(actor, [emp.id]),
    shiftHoursFor([emp.id]),
  ]);
  const { photoFileId, managerId: _m, status: _s, ...rest } = emp;
  return {
    ...rest,
    photoUrl: photoUrl(photoFileId),
    /** Working hours from the attendance shift (source of truth). */
    hours: (hours.get(emp.id) ?? null) as ShiftHours | null,
    schedule: schedule ? { startTime: schedule.startTime, endTime: schedule.endTime, workDays: schedule.workDays, note: schedule.note } : null,
    teams: tags.get(emp.id) ?? [],
    manager: manager[0] ? { ...manager[0], photoUrl: photoUrl(manager[0].photoFileId) } : null,
    reports: reports.map((r) => ({ ...r, photoUrl: photoUrl(r.photoFileId) })),
    presence: presence.get(emp.id) ?? null,
  };
}

/** Org chart (ORG-05) derived from reporting lines. */
export async function getOrgChart(actor: Actor) {
  authorize(actor, "people.read");
  const rows = await db
    .select({
      id: employees.id,
      name: employees.displayName,
      designation: employees.designation,
      department: employees.department,
      timezone: employees.timezone,
      managerId: employees.reportingManagerId,
      photoFileId: employees.photoFileId,
    })
    .from(employees)
    .where(eq(employees.status, "active"))
    .orderBy(asc(employees.displayName));
  const tags = await teamsByEmployee(db, rows.map((r) => r.id));
  const nodes: OrgNodeInput[] = rows.map(({ photoFileId, ...r }) => ({
    ...r,
    photoUrl: photoUrl(photoFileId),
    primaryTeam: tags.get(r.id)?.find((t) => t.isPrimary)?.name ?? tags.get(r.id)?.[0]?.name ?? null,
  }));
  return buildOrgTree(nodes);
}
