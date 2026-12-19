import "server-only";
import { defaultZoneOf, normalizeTimeZones } from "@/platform/region/zones";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz/policy";
import { ROLES, ROLE_RANK, type Role } from "@/platform/authz/permissions";
import { DomainError, isAppError } from "@/platform/errors";
import { logger } from "@/platform/logger";
import type { Actor } from "@/platform/authz/actor";
import { scanZip } from "@/modules/engine/extract";
import { loadCompanySettings } from "@/modules/settings/service";
import { addAllowedEmail } from "@/modules/identity/service";
import { createCompensationRecord } from "@/modules/payroll/service";
import { payLineTypes } from "@/modules/payroll/schema";
import { allowedEmails, employees, teamMemberships, teamTypes, teams } from "../schema";
import {
  MAX_ROSTER_ROWS,
  leadsMainTeam,
  orderForCreate,
  parseCsv,
  readRosterTable,
  validateRoster,
  type RosterCell,
  type RosterContext,
  type RosterPerson,
  type RosterPreview,
} from "../roster";
import { createEmployee } from "./people";
import { addTeamMember, createTeam, createTeamType, setTeamLead } from "./teams";

/** Server actions carry the file; keep it under Next's 1 MB action body limit. */
export const MAX_ROSTER_BYTES = 900 * 1024;

const ZIP_LIMITS = { maxEntries: 200, maxEntryBytes: 16 * 1024 * 1024, maxTotalBytes: 32 * 1024 * 1024, maxRatio: 100, ratioFloorBytes: 1024 * 1024 };

/** Read an uploaded roster (.csv / .txt or .xlsx) into rows of cells. Untrusted input: size-capped, zip-bomb checked. */
export async function readRosterUpload(file: { filename: string; body: Buffer }): Promise<RosterCell[][]> {
  if (file.body.length === 0) throw new DomainError("The file is empty. Download the template and fill it in.");
  if (file.body.length > MAX_ROSTER_BYTES) throw new DomainError(`The file is larger than 900 KB. Import at most ${MAX_ROSTER_ROWS} people at a time.`);
  const name = file.filename.toLowerCase();
  const isZip = file.body.length > 4 && file.body.readUInt32LE(0) === 0x04034b50;
  if (name.endsWith(".xlsx") || isZip) {
    if (!isZip) throw new DomainError("This .xlsx file is damaged. Save it again from Excel or Google Sheets.");
    const scan = scanZip(file.body, ZIP_LIMITS);
    if (!scan.ok) throw new DomainError(`This Excel file cannot be read safely: ${scan.reason}.`);
    try {
      const { default: readXlsxFile } = await import("read-excel-file/node");
      const sheets = await readXlsxFile(file.body);
      return ((sheets[0]?.data ?? []) as unknown[][]).map((r) => r.map((c) => (c instanceof Date || typeof c === "number" || typeof c === "boolean" || typeof c === "string" || c === null ? c : String(c))));
    } catch (err) {
      logger.warn({ err }, "roster xlsx unreadable");
      throw new DomainError("This Excel file cannot be read. Save it again as .xlsx, or as CSV.");
    }
  }
  if (name.endsWith(".xls") || name.endsWith(".numbers") || name.endsWith(".ods")) throw new DomainError("Save the file as .xlsx or CSV first, then upload it.");
  const text = file.body.toString("utf8");
  if (text.includes("\u0000")) throw new DomainError("This does not look like a CSV file. Upload a .csv or .xlsx file.");
  return parseCsv(text);
}

/** Roles this actor may give at import (same rule as Add person). */
export function assignableRoles(actor: Actor): Role[] {
  if (!can(actor, "roles.manage")) return ["employee"];
  return ROLES.filter((r) => actor.role === "super_admin" || ROLE_RANK[r] < ROLE_RANK[actor.role]);
}

/** What the portal already holds, for the pure validator. */
export async function rosterContext(actor: Actor, opts: { createMissingTeams: boolean }): Promise<RosterContext> {
  const settings = await loadCompanySettings();
  const [people, alts, teamRows] = await Promise.all([
    db.select({ id: employees.id, email: employees.workEmail, code: employees.employeeCode, name: employees.displayName, status: employees.status }).from(employees),
    db.select({ email: allowedEmails.email }).from(allowedEmails).where(isNull(allowedEmails.revokedAt)),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(isNull(teams.archivedAt)),
  ]);
  return {
    domain: settings.workspaceDomain,
    defaultTimezone: defaultZoneOf(normalizeTimeZones(settings.timeZones)),
    existingWorkEmails: new Set(people.map((p) => p.email.toLowerCase())),
    existingAlternateEmails: new Set(alts.map((a) => a.email.toLowerCase())),
    existingCodes: new Set(people.map((p) => p.code.toUpperCase())),
    managers: new Map(people.filter((p) => p.status === "active").map((p) => [p.email.toLowerCase(), { id: p.id, name: p.name }])),
    teams: new Map(teamRows.map((t) => [t.name.toLowerCase(), t])),
    assignableRoles: assignableRoles(actor),
    canSetSalary: can(actor, "compensation.manage"),
    createMissingTeams: opts.createMissingTeams && can(actor, "teams.manage"),
  };
}

/** Dry run: read and check the file; nothing is written. */
export async function previewRoster(actor: Actor, file: { filename: string; body: Buffer }, opts: { createMissingTeams: boolean }): Promise<RosterPreview> {
  authorize(actor, "people.manage");
  const matrix = await readRosterUpload(file);
  return validateRoster(readRosterTable(matrix), await rosterContext(actor, opts));
}

export interface RosterImportResult {
  created: { line: number; id: string; code: string; name: string }[];
  failed: { line: number; message: string }[];
  /** Things that did not stop the person being created (alternate email, salary, extra team). */
  notes: { line: number; message: string }[];
  teamsCreated: string[];
  employeeIds: string[];
}

async function defaultTeamTypeId(actor: Actor): Promise<string> {
  const [first] = await db.select({ id: teamTypes.id, name: teamTypes.name }).from(teamTypes).orderBy(teamTypes.createdAt).limit(1);
  if (first) return first.id;
  const created = await createTeamType(actor, { name: "Department", description: "A group of people who do the same kind of work." });
  return created.id;
}

const errText = (err: unknown) => (isAppError(err) ? err.message : "Something went wrong with this person.");

/**
 * Create everyone in a clean file. The file is checked again first (a dry run that found no problems
 * is the only way in); then teams are created, then people in reporting order (managers first). Each
 * person is created on their own, so one failure never undoes the others; the result lists both.
 */
export async function importRoster(
  actor: Actor,
  file: { filename: string; body: Buffer },
  opts: { createMissingTeams: boolean; startOnboarding: boolean },
): Promise<RosterImportResult> {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const ctx = await rosterContext(actor, opts);
  const preview = validateRoster(readRosterTable(await readRosterUpload(file)), ctx);
  if (!preview.ready) throw new DomainError("Fix the problems in the file first. Nothing was created.");

  const result: RosterImportResult = { created: [], failed: [], notes: [], teamsCreated: [], employeeIds: [] };
  const teamIds = new Map<string, string>([...ctx.teams.values()].map((t) => [t.name.toLowerCase(), t.id]));
  if (preview.teamsToCreate.length) {
    const typeId = await defaultTeamTypeId(actor);
    for (const name of preview.teamsToCreate) {
      const team = await createTeam(actor, { name, teamTypeId: typeId });
      teamIds.set(name.toLowerCase(), team.id);
      result.teamsCreated.push(team.name);
    }
  }

  const lineOf = new Map(preview.rows.filter((r) => r.person).map((r) => [r.person!.workEmail, r.line]));
  const createdByEmail = new Map<string, string>();
  let basicLineId: string | null | undefined;

  for (const p of orderForCreate(preview.rows.flatMap((r) => (r.person ? [r.person] : [])))) {
    const line = lineOf.get(p.workEmail) ?? 0;
    const managerId = p.managerEmail ? (ctx.managers.get(p.managerEmail)?.id ?? createdByEmail.get(p.managerEmail) ?? null) : null;
    if (p.managerEmail && !managerId) {
      result.failed.push({ line, message: "The manager was not created, so this person was skipped." });
      continue;
    }
    let id: string;
    let code: string;
    try {
      const created = await createEmployee(actor, toEmployeeInput(p, managerId, p.teams[0] ? (teamIds.get(p.teams[0].toLowerCase()) ?? null) : null, opts.startOnboarding));
      id = created.id;
      code = created.code;
    } catch (err) {
      result.failed.push({ line, message: errText(err) });
      continue;
    }
    createdByEmail.set(p.workEmail, id);
    result.created.push({ line, id, code, name: p.workName ?? `${p.firstName} ${p.lastName}` });
    result.employeeIds.push(id);

    // Team Leads and Managers lead their main team: leave ("lead, then manager") and team reports
    // route through leads, so a team created by the import must not be left without one.
    const mainTeamId = p.teams[0] ? teamIds.get(p.teams[0].toLowerCase()) : undefined;
    if (mainTeamId && leadsMainTeam(p)) {
      const [m] = await db
        .select({ id: teamMemberships.id })
        .from(teamMemberships)
        .where(and(eq(teamMemberships.teamId, mainTeamId), eq(teamMemberships.employeeId, id), isNull(teamMemberships.leftAt)));
      if (!m) result.notes.push({ line, message: `Not made lead of ${p.teams[0]}: they are not in the team.` });
      else await setTeamLead(actor, m.id, true).catch((err) => result.notes.push({ line, message: `Not made lead of ${p.teams[0]}: ${errText(err)}` }));
    }

    for (const extra of p.teams.slice(1)) {
      const teamId = teamIds.get(extra.toLowerCase());
      if (!teamId) continue;
      await addTeamMember(actor, { teamId, employeeId: id, isPrimary: false }).catch((err) => result.notes.push({ line, message: `Not added to ${extra}: ${errText(err)}` }));
    }
    if (p.alternateEmail) {
      await addAllowedEmail(actor, { employeeId: id, email: p.alternateEmail, note: "Added by the roster import" }).catch((err) =>
        result.notes.push({ line, message: `Alternate email not added: ${errText(err)}` }),
      );
    }
    if (p.salaryUsd && can(actor, "compensation.manage")) {
      if (basicLineId === undefined) {
        const [basic] = await db.select({ id: payLineTypes.id }).from(payLineTypes).where(and(eq(payLineTypes.code, "basic"), isNull(payLineTypes.archivedAt)));
        basicLineId = basic?.id ?? null;
      }
      if (!basicLineId) result.notes.push({ line, message: "Salary not saved: payroll has no Basic Salary line yet. Add it in Payroll settings." });
      else {
        await createCompensationRecord(actor, {
          employeeId: id,
          effectiveFrom: p.dateOfJoining,
          reason: "initial",
          note: "Added by the roster import",
          lines: [{ lineTypeId: basicLineId, amount: p.salaryUsd }],
        }).catch((err) => result.notes.push({ line, message: `Salary not saved: ${errText(err)}` }));
      }
    }
  }

  await audit(
    actor,
    "people.roster.import",
    { type: "roster_import" },
    { rows: preview.rows.length, created: result.created.length, failed: result.failed.length, teamsCreated: result.teamsCreated.length },
  );
  return result;
}

function toEmployeeInput(p: RosterPerson, managerId: string | null, primaryTeamId: string | null, startOnboarding: boolean) {
  return {
    firstName: p.firstName,
    lastName: p.lastName,
    workName: p.workName ?? "",
    workEmail: p.workEmail,
    designation: p.designation,
    department: p.department,
    employmentType: p.employmentType,
    workLocation: p.workLocation,
    dateOfJoining: p.dateOfJoining,
    timezone: p.timezone,
    reportingManagerId: managerId,
    role: p.role,
    primaryTeamId,
    startOnboarding,
    employeeCode: p.employeeCode,
  };
}
