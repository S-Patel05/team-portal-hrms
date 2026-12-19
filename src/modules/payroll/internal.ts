import "server-only";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { auditLog } from "@/platform/audit/schema";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import type { Actor } from "@/platform/authz/actor";
import { roleMayHold, type Permission } from "@/platform/authz/permissions";
import { companySettings } from "@/modules/settings/schema";
import { allowedEmails, employees } from "@/modules/org/schema";
import { ownerSignatory } from "@/platform/authz/owner";
import { payLineTypes, payrollRuns, payrollSettings } from "./schema";
import { DEFAULT_FOOTER_NOTE, DEFAULT_SHOW } from "./slip";
import type { RunStatus } from "./calc";

export const PAYROLL_STAFF_PERMISSIONS: Permission[] = [
  "payroll.prepare",
  "payroll.approve",
  "payroll.disburse",
  "payroll.publish",
  "compensation.view",
];

/**
 * Payroll staff = one of these permissions at ORG scope. Payroll screens show every run line
 * with legal names (BUILD-CONTRACT §9), so a narrow self/team-scoped grant does not qualify.
 */
export function isPayrollStaff(actor: Actor): boolean {
  return PAYROLL_STAFF_PERMISSIONS.some((p) => actor.permissions.get(p) === "org");
}

export function requirePayrollStaff(actor: Actor): void {
  if (!isPayrollStaff(actor)) throw new ForbiddenError("Payroll is limited to payroll staff.");
}

export type PayrollPermission = "payroll.prepare" | "payroll.approve" | "payroll.disburse" | "payroll.publish";

/**
 * Run work (prepare, approve, disburse, publish) is company-wide: it moves everyone's pay and
 * shows legal names. Like `isPayrollStaff`, only an ORG-scope grant counts; a narrow (self or
 * team) per-user grant of a payroll permission authorizes nothing here.
 */
export function canPayroll(actor: Actor, permission: PayrollPermission): boolean {
  // FINX-01: payroll administration and compensation are Super Admin only (roleMayHold).
  return roleMayHold(actor.role, permission) && actor.permissions.get(permission) === "org";
}

export function authorizePayroll(actor: Actor, permission: PayrollPermission): void {
  if (!canPayroll(actor, permission)) throw new ForbiddenError("You do not have permission to do that.");
}

/**
 * Slips print the LEGAL name (BUILD-CONTRACT §9). A record whose legal name is still an
 * unverified placeholder (`legal_name_needs_review`, e.g. a bootstrapped account whose
 * Google profile said "Ravi M") must never get a slip: refuse, naming the people to fix by
 * their WORK name (the audience may not see legal names yet, and the placeholder is wrong).
 */
export async function assertLegalNamesVerified(conn: DbOrTx, employeeIds: readonly string[]): Promise<void> {
  const ids = [...new Set(employeeIds)];
  if (ids.length === 0) return;
  const rows = await conn
    .select({ name: employees.displayName, code: employees.employeeCode })
    .from(employees)
    .where(and(inArray(employees.id, ids), eq(employees.legalNameNeedsReview, true)))
    .orderBy(employees.employeeCode);
  if (rows.length === 0) return;
  const who = rows.map((r) => `${r.name} (${r.code})`).join(", ");
  throw new DomainError(
    `Verify the legal name of ${who} on their People record first. Salary slips carry the name exactly as on the CNIC or passport.`,
  );
}

export type RunRow = typeof payrollRuns.$inferSelect;

export async function loadRun(conn: DbOrTx, runId: string, opts: { forUpdate?: boolean } = {}): Promise<RunRow> {
  const q = conn.select().from(payrollRuns).where(eq(payrollRuns.id, runId));
  const [run] = opts.forUpdate ? await q.for("update") : await q;
  if (!run) throw new NotFoundError("Payroll run not found.");
  return run;
}

/** Audit actions that shape a run's contents (who "made" it, for maker-checker). */
const RUN_MAKER_ACTIONS = ["payroll.run.create", "payroll.run.regenerate", "payroll.item.add", "payroll.item.remove", "payroll.run.submit"];
const ITEM_MAKER_ACTIONS = ["payroll.item.update"];

/**
 * Everyone who built or changed a run (PAY-03, PITFALLS C5): the preparer plus every person
 * who rebuilt it, added, removed or edited a line, or submitted it. Read from the append-only
 * audit log, which every such change writes in the same transaction. None of them may
 * approve the run.
 */
export async function runContributors(conn: DbOrTx, run: Pick<RunRow, "id" | "preparedBy">): Promise<Set<string>> {
  const rows = await conn
    .selectDistinct({ id: auditLog.actorEmployeeId })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.outcome, "success"),
        isNotNull(auditLog.actorEmployeeId),
        or(
          and(eq(auditLog.entityType, "payroll_run"), eq(auditLog.entityId, run.id), inArray(auditLog.action, RUN_MAKER_ACTIONS)),
          and(eq(auditLog.entityType, "payroll_item"), inArray(auditLog.action, ITEM_MAKER_ACTIONS), sql`${auditLog.meta}->>'runId' = ${run.id}`),
        ),
      ),
    );
  const makers = new Set([run.preparedBy, ...rows.map((r) => r.id).filter((x): x is string => Boolean(x))]);
  return withIdentityControllers(conn, makers);
}

/**
 * Identity control counts as contribution (maker-checker, AUTH-03): whoever added a live
 * alternate Google sign-in on a maker could have acted AS that maker, and anyone carrying a
 * live alternate added by a maker could be that maker under another name. Both are added to
 * the excluded set, so one person can never make and check the same run through a second
 * sign-in identity (including alternates added before only Super Admins could add them).
 */
async function withIdentityControllers(conn: DbOrTx, makers: Set<string>): Promise<Set<string>> {
  const ids = [...makers].filter(Boolean);
  if (ids.length === 0) return makers;
  const rows = await conn
    .select({ employeeId: allowedEmails.employeeId, addedBy: allowedEmails.addedBy })
    .from(allowedEmails)
    .where(and(isNull(allowedEmails.revokedAt), or(inArray(allowedEmails.employeeId, ids), inArray(allowedEmails.addedBy, ids))));
  const out = new Set(makers);
  for (const r of rows) {
    if (r.addedBy && makers.has(r.employeeId)) out.add(r.addedBy);
    if (r.addedBy && makers.has(r.addedBy)) out.add(r.employeeId);
  }
  return out;
}

const STATUS_COPY: Record<RunStatus, string> = {
  draft: "a draft",
  in_review: "in review",
  approved: "approved",
  funded: "funded",
  disbursing: "being disbursed",
  reconciled: "reconciled",
  published: "published",
  closed: "closed",
};

export function assertRunStatus(run: RunRow, allowed: RunStatus[], action: string): void {
  if (!allowed.includes(run.status)) {
    throw new ConflictError(`This run is ${STATUS_COPY[run.status]}, so you cannot ${action} now.`);
  }
}

export type PayrollSettingsRow = typeof payrollSettings.$inferSelect;

/** The payroll settings singleton (created with defaults on first read). */
export async function getPayrollSettingsRow(conn: DbOrTx = db): Promise<PayrollSettingsRow> {
  const [row] = await conn.select().from(payrollSettings).where(eq(payrollSettings.id, "payroll"));
  if (row) return row;
  // Default authorized signatory = the Owner (BUILD-CONTRACT §10), by legal name.
  const owner = await ownerSignatory(conn);
  const [created] = await conn
    .insert(payrollSettings)
    .values({
      id: "payroll",
      slipTitle: "Salary Slip",
      footerNote: DEFAULT_FOOTER_NOTE,
      signatoryName: owner?.name ?? "Authorized signatory",
      signatoryTitle: owner?.title ?? "",
      show: DEFAULT_SHOW,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [again] = await conn.select().from(payrollSettings).where(eq(payrollSettings.id, "payroll"));
  return again;
}

export async function getCompany(conn: DbOrTx = db) {
  const [c] = await conn.select().from(companySettings).where(eq(companySettings.id, "company"));
  return (
    c ?? {
      name: "Your company",
      legalName: "Your company",
      contact: { email: "", phone: "", address: "", website: "" },
      workWeek: [1, 2, 3, 4, 5],
    }
  );
}

export type LineTypeRow = typeof payLineTypes.$inferSelect;

export async function lineTypesById(conn: DbOrTx, ids?: string[]): Promise<Map<string, LineTypeRow>> {
  const rows = ids
    ? ids.length
      ? await conn.select().from(payLineTypes).where(inArray(payLineTypes.id, ids))
      : []
    : await conn.select().from(payLineTypes);
  return new Map(rows.map((r) => [r.id, r]));
}

export async function lineTypeByCode(conn: DbOrTx, code: string): Promise<LineTypeRow> {
  const [row] = await conn.select().from(payLineTypes).where(and(eq(payLineTypes.code, code)));
  if (!row) throw new NotFoundError(`Pay line "${code}" is not configured.`);
  return row;
}

/** Postgres error from a payroll trigger → user-facing conflict. */
export function isImmutabilityError(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23001" || e?.cause?.code === "23001";
}
