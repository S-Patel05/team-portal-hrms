import "server-only";
import { and, eq } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { audit } from "../audit";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "../errors";
import { companySettings } from "@/modules/settings/schema";
import { employees } from "@/modules/org/schema";
import { legalFullName } from "@/modules/org/names";
import { assertWritable } from "./policy";
import type { Actor } from "./actor";

/**
 * Owner and Super Admin rules (BUILD-CONTRACT §10). Enforced here, in the service layer,
 * for every role / access / status change:
 *  - any Super Admin may GRANT Super Admin;
 *  - only the Owner may revoke, demote or deactivate a Super Admin, or change a Super
 *    Admin's permission grants;
 *  - nobody may demote, deactivate or change the access of the Owner, and nobody but the
 *    Owner edits the Owner's record;
 *  - a Super Admin's sign-in identity (work email, alternate Google emails) and the
 *    reactivation/restoration of a deactivated Super Admin are Owner-only; the Owner's own
 *    sign-in identity is changed only by the Owner;
 *  - ownership moves only through `transferOwnership`, by the Owner, to another active
 *    Super Admin, with a typed confirmation.
 * When no Owner is recorded (a legacy database), Super Admins are peers (pre-§10 rules),
 * but nobody can claim ownership from inside the app: the Owner is recorded only by the
 * production bootstrap (first `BOOTSTRAP_SUPER_ADMIN_EMAILS` address), the seed, or the
 * server-side `pnpm owner:record <work email>` command.
 */

/**
 * - `signin`: work email or alternate Google sign-in emails (an access change).
 * - `reactivate`: reactivate or restore a deactivated/archived person.
 */
export type ProtectedChange = "demote" | "deactivate" | "access" | "edit" | "signin" | "reactivate";

/** The Owner's employee id, or null when none is recorded. */
export async function getOwnerEmployeeId(conn: DbOrTx = db): Promise<string | null> {
  const [row] = await conn.select({ id: companySettings.ownerEmployeeId }).from(companySettings).where(eq(companySettings.id, "company"));
  return row?.id ?? null;
}

export async function isOwner(actor: Pick<Actor, "employeeId">, conn: DbOrTx = db): Promise<boolean> {
  const owner = await getOwnerEmployeeId(conn);
  return owner !== null && owner === actor.employeeId;
}

const COPY: Record<ProtectedChange, { owner: string; superAdmin: string }> = {
  demote: {
    owner: "The Owner’s role cannot be changed. Ownership can only be transferred by the Owner.",
    superAdmin: "Only the Owner can demote a Super Admin.",
  },
  deactivate: {
    owner: "The Owner cannot be deactivated. Ownership can only be transferred by the Owner.",
    superAdmin: "Only the Owner can deactivate a Super Admin.",
  },
  access: {
    owner: "Nobody can change the Owner’s access.",
    superAdmin: "Only the Owner can change a Super Admin’s access.",
  },
  edit: {
    owner: "Only the Owner can change the Owner’s record.",
    superAdmin: "Only a Super Admin can change a Super Admin’s record.",
  },
  signin: {
    owner: "Only the Owner can change how the Owner signs in.",
    superAdmin: "Only the Owner can change how a Super Admin signs in.",
  },
  reactivate: {
    owner: "Only the Owner can change the Owner’s access.",
    superAdmin: "Only the Owner can reactivate a Super Admin.",
  },
};

/** Changes the Owner may make to their OWN record (never demote/deactivate/strip access). */
const OWNER_SELF_CHANGES: readonly ProtectedChange[] = ["edit", "signin"];

/** Pure decision (unit-tested): null = allowed, else the refusal message. */
export function ownerRuleViolation(
  actor: Pick<Actor, "employeeId" | "role" | "kind">,
  target: { id: string; role: string },
  change: ProtectedChange,
  ownerId: string | null,
): string | null {
  if (actor.kind === "system") return null;
  if (ownerId && target.id === ownerId) {
    // The Owner may edit their own record; nobody (not even the Owner) demotes,
    // deactivates or strips the Owner — transfer ownership first.
    if (OWNER_SELF_CHANGES.includes(change) && actor.employeeId === ownerId) return null;
    return COPY[change].owner;
  }
  if (target.role !== "super_admin") return null;
  if (actor.role !== "super_admin") return COPY[change].superAdmin;
  if (change === "edit") return null;
  if (!ownerId) return null; // legacy: Super Admins are peers until an Owner is recorded
  return actor.employeeId === ownerId ? null : COPY[change].superAdmin;
}

/**
 * Throw (and audit the denied attempt outside the caller's transaction) when `actor` may
 * not make `change` to `target`.
 */
export async function assertOwnerRules(
  conn: DbOrTx,
  actor: Actor,
  target: { id: string; role: string },
  change: ProtectedChange,
): Promise<void> {
  const ownerId = await getOwnerEmployeeId(conn);
  const problem = ownerRuleViolation(actor, target, change, ownerId);
  if (!problem) return;
  await audit(actor, "owner_rules.denied", { type: "employee", id: target.id }, { change, targetRole: target.role, targetIsOwner: target.id === ownerId }, {
    outcome: "denied",
    sensitive: true,
  });
  throw new ForbiddenError(problem);
}

/**
 * Transfer ownership (the Owner only) to another active Super Admin. `confirmCode` must
 * equal the new Owner's employee code (typed confirmation). With no Owner recorded this
 * refuses: ownership is never claimable from inside the app (see `recordOwnerFromCli`).
 */
export async function transferOwnership(actor: Actor, input: { toEmployeeId: string; confirmCode: string; reason?: string | null }) {
  assertWritable(actor);
  if (actor.role !== "super_admin") throw new ForbiddenError("Only the Owner can transfer ownership.");
  return db.transaction(async (tx) => {
    const [settings] = await tx.select({ owner: companySettings.ownerEmployeeId }).from(companySettings).where(eq(companySettings.id, "company")).for("update");
    if (!settings) throw new NotFoundError("Company settings are missing.");
    const current = settings.owner;
    if (!current) {
      throw new ForbiddenError("No Owner is recorded. The Owner is set by the first production sign-in or on the server with `pnpm owner:record`.");
    }
    if (current !== actor.employeeId) throw new ForbiddenError("Only the Owner can transfer ownership.");
    if (input.toEmployeeId === current) throw new ConflictError("They are already the Owner.");
    const [target] = await tx
      .select({ id: employees.id, role: employees.role, status: employees.status, code: employees.employeeCode })
      .from(employees)
      .where(eq(employees.id, input.toEmployeeId))
      .for("update");
    if (!target) throw new NotFoundError("Employee not found.");
    if (target.role !== "super_admin" || target.status !== "active") {
      throw new DomainError("Ownership can only go to an active Super Admin. Make them a Super Admin first.");
    }
    if (input.confirmCode.trim().toUpperCase() !== target.code.toUpperCase()) {
      throw new DomainError(`Type ${target.code} to confirm the transfer.`, { confirmCode: [`Type ${target.code}`] });
    }
    await tx.update(companySettings).set({ ownerEmployeeId: target.id }).where(and(eq(companySettings.id, "company")));
    await audit(actor, "owner.transfer", { type: "employee", id: target.id }, { from: current, to: target.id, reason: input.reason ?? null }, { tx, sensitive: true });
    return { ownerEmployeeId: target.id, previousOwnerEmployeeId: current };
  });
}

/**
 * Server-side recovery for a database with no Owner (`pnpm owner:record <work email>`):
 * records an active Super Admin as the Owner. Never replaces an existing Owner. Audited.
 */
export async function recordOwnerFromCli(workEmail: string): Promise<{ employeeId: string; code: string }> {
  return db.transaction(async (tx) => {
    const [settings] = await tx.select({ owner: companySettings.ownerEmployeeId }).from(companySettings).where(eq(companySettings.id, "company")).for("update");
    if (!settings) throw new NotFoundError("Company settings are missing.");
    if (settings.owner) throw new ConflictError("An Owner is already recorded. Only the Owner can transfer ownership, from the Access page.");
    const [target] = await tx
      .select({ id: employees.id, role: employees.role, status: employees.status, code: employees.employeeCode })
      .from(employees)
      .where(eq(employees.workEmail, workEmail.trim().toLowerCase()));
    if (!target) throw new NotFoundError("No employee has that work email.");
    if (target.role !== "super_admin" || target.status !== "active") throw new DomainError("The Owner must be an active Super Admin.");
    await tx.update(companySettings).set({ ownerEmployeeId: target.id }).where(eq(companySettings.id, "company"));
    await audit(null, "owner.record", { type: "employee", id: target.id }, { via: "cli" }, { tx, sensitive: true });
    return { employeeId: target.id, code: target.code };
  });
}

/** Record the Owner when none is set (seed / bootstrap). Never replaces an existing Owner. */
export async function recordOwnerIfUnset(conn: DbOrTx, employeeId: string): Promise<boolean> {
  const current = await getOwnerEmployeeId(conn);
  if (current) return false;
  const res = await conn.update(companySettings).set({ ownerEmployeeId: employeeId }).where(eq(companySettings.id, "company")).returning({ id: companySettings.id });
  return res.length > 0;
}

/** Default authorized signatory for slips and documents: the Owner's LEGAL name and title. */
export async function ownerSignatory(conn: DbOrTx = db): Promise<{ employeeId: string; name: string; title: string } | null> {
  const ownerId = await getOwnerEmployeeId(conn);
  if (!ownerId) return null;
  const [o] = await conn
    .select({ firstName: employees.firstName, lastName: employees.lastName, designation: employees.designation })
    .from(employees)
    .where(eq(employees.id, ownerId));
  if (!o) return null;
  const [c] = await conn.select({ name: companySettings.name }).from(companySettings).where(eq(companySettings.id, "company"));
  return { employeeId: ownerId, name: legalFullName(o), title: `${o.designation}, ${c?.name ?? "the company"}` };
}
