import "server-only";
import { and, desc, eq, gt, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { authorize, assertWritable } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, NotFoundError, ForbiddenError, DomainError } from "@/platform/errors";
import { getRequestMeta } from "@/platform/http/request-meta";
import { newId } from "@/platform/ids";
import { logger } from "@/platform/logger";
import { publish } from "@/platform/realtime/publish";
import {
  evaluateGoogleSignIn,
  normalizeEmail,
  type GateAdmit,
  type GateDecision,
  type GateLookups,
  type GoogleClaims,
} from "@/platform/auth/gate";
import { viewAsSessions } from "@/platform/authz/schema";
import { assertOwnerRules, recordOwnerIfUnset } from "@/platform/authz/owner";
import { assertCanControlSignIn, assertOutranks } from "@/platform/authz/escalation";
import { notify } from "@/platform/notifications";
import { allowedEmails, employees } from "@/modules/org/schema";
import { deriveDisplayName } from "@/modules/org/names";
import { companySettings } from "@/modules/settings/schema";
import { revokeGrantsForUser } from "@/modules/devices/revoke";
import { accounts, sessions, signInAttempts, users } from "./schema";
import { orgTimezone } from "@/modules/settings/region";

/** DB-backed lookups for the pure sign-in gate. */
export const gateLookups: GateLookups = {
  async findEmployeeByWorkEmail(email) {
    const [e] = await db
      .select({ id: employees.id, userId: employees.userId, status: employees.status, workEmail: employees.workEmail, role: employees.role })
      .from(employees)
      .where(eq(employees.workEmail, email.toLowerCase()))
      .limit(1);
    return e ?? null;
  },
  async findEmployeeById(id) {
    const [e] = await db
      .select({ id: employees.id, userId: employees.userId, status: employees.status, workEmail: employees.workEmail })
      .from(employees)
      .where(eq(employees.id, id))
      .limit(1);
    return e ?? null;
  },
  async findActiveAllowedEmail(email) {
    const [a] = await db
      .select({ id: allowedEmails.id, employeeId: allowedEmails.employeeId, email: allowedEmails.email, googleSub: allowedEmails.googleSub })
      .from(allowedEmails)
      .where(and(eq(allowedEmails.email, email), isNull(allowedEmails.revokedAt)))
      .limit(1);
    return a ?? null;
  },
  async findAllowedEmailBySub(sub) {
    // Prefer a live binding; among revoked ones, the most recent.
    const [a] = await db
      .select({
        id: allowedEmails.id,
        employeeId: allowedEmails.employeeId,
        email: allowedEmails.email,
        googleSub: allowedEmails.googleSub,
        revokedAt: allowedEmails.revokedAt,
      })
      .from(allowedEmails)
      .where(eq(allowedEmails.googleSub, sub))
      .orderBy(sql`${allowedEmails.revokedAt} IS NOT NULL`, desc(allowedEmails.createdAt))
      .limit(1);
    if (!a) return null;
    if (a.revokedAt) {
      // An admin re-approved the same address after revoking it (a new, unbound row): the
      // old revocation no longer applies, so let the gate's allowlist path bind the new row.
      const [readded] = await db
        .select({ id: allowedEmails.id })
        .from(allowedEmails)
        .where(and(eq(allowedEmails.email, a.email), isNull(allowedEmails.revokedAt), isNull(allowedEmails.googleSub), gt(allowedEmails.createdAt, a.revokedAt)))
        .limit(1);
      if (readded) return null;
    }
    return { ...a, revoked: a.revokedAt !== null };
  },
  async findGoogleSubForUser(userId) {
    // Only the PRIMARY google binding counts here: subs bound to alternates live in allowed_emails.
    const rows = await db
      .select({ accountId: accounts.accountId })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "google")));
    if (rows.length === 0) return null;
    const alternates = await db
      .select({ sub: allowedEmails.googleSub })
      .from(allowedEmails)
      .innerJoin(employees, eq(employees.id, allowedEmails.employeeId))
      .where(eq(employees.userId, userId));
    const altSubs = new Set(alternates.map((a) => a.sub).filter(Boolean));
    return rows.map((r) => r.accountId).find((s) => !altSubs.has(s)) ?? null;
  },
};

export async function recordSignInAttempt(input: {
  claims?: Partial<GoogleClaims>;
  method: "google" | "dev";
  decision: GateDecision | { ok: true; employeeId: string };
}) {
  const meta = await getRequestMeta();
  const ok = input.decision.ok;
  await db.insert(signInAttempts).values({
    email: input.claims?.email?.toLowerCase() ?? null,
    googleSub: input.claims?.sub ?? null,
    hostedDomain: input.claims?.hd ?? null,
    emailVerified:
      input.claims?.emailVerified === undefined ? null : input.claims.emailVerified === true || input.claims.emailVerified === "true",
    method: input.method,
    outcome: ok ? "allowed" : "denied",
    reason: ok ? ("kind" in input.decision ? input.decision.kind : "dev") : input.decision.reason,
    employeeId: ok ? input.decision.employeeId : null,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
}

/**
 * Explicit, admin-controlled binding of a Google `sub` to the employee's user (the
 * opposite of Better Auth's implicit linking, which is disabled). Called only after the
 * gate approved the identity.
 */
export async function bindGoogleIdentity(decision: GateAdmit, sub: string) {
  await db.transaction(async (tx) => {
    // Serialize concurrent first sign-ins of the same Google account (one accounts row per sub).
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`kw.google_sub:${sub}`}))`);
    const [existing] = await tx
      .select({ id: accounts.id, userId: accounts.userId })
      .from(accounts)
      .where(and(eq(accounts.providerId, "google"), eq(accounts.accountId, sub)))
      .limit(1);
    if (existing && existing.userId !== decision.userId) throw new ConflictError("Google account bound to another user");
    if (!existing) {
      await tx.insert(accounts).values({ providerId: "google", accountId: sub, userId: decision.userId });
    }
    if (decision.kind === "alternate" && decision.allowedEmailId && decision.bindSub) {
      // A re-approved address: the sub moves from the revoked row (kept as history, with
      // its revocation) to the new one (`google_sub` is unique).
      await tx
        .update(allowedEmails)
        .set({ googleSub: null })
        .where(and(eq(allowedEmails.googleSub, sub), sql`${allowedEmails.revokedAt} IS NOT NULL`));
      await tx
        .update(allowedEmails)
        .set({ googleSub: sub, boundAt: new Date() })
        .where(and(eq(allowedEmails.id, decision.allowedEmailId), isNull(allowedEmails.googleSub)));
    }
    await audit(
      null,
      "auth.identity.bound",
      { type: "employee", id: decision.employeeId },
      { kind: decision.kind },
      { tx },
    );
  });
}

/** Advisory-lock key shared by every bootstrap attempt (one provisioning at a time). */
const BOOTSTRAP_LOCK = "kw.bootstrap_super_admin";

async function nextEmployeeCode(conn: DbOrTx): Promise<string> {
  const [r] = await conn
    .execute<{ n: number | null }>(sql`SELECT max((regexp_match(employee_code, '^EMP-(\\d+)$'))[1]::int) AS n FROM employees`)
    .then((x) => x.rows);
  return `EMP-${String((r?.n ?? 0) + 1).padStart(3, "0")}`;
}

/**
 * Employee code for a bootstrapped address: its list position when free (Owner = EMP-001,
 * second address = EMP-002, matching the roster in BUILD-CONTRACT §6/§10), else the next code.
 */
async function bootstrapEmployeeCode(conn: DbOrTx, position: number): Promise<string> {
  if (position >= 0) {
    const preferred = `EMP-${String(position + 1).padStart(3, "0")}`;
    const [taken] = await conn.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, preferred)).limit(1);
    if (!taken) return preferred;
  }
  return nextEmployeeCode(conn);
}

/**
 * Names for a bootstrapped Super Admin, from the Google profile. The profile name is the
 * person's Workspace identity, so it is kept as the WORK name (e.g. "Ravi M") and is what
 * the portal shows. The same name is also a PLACEHOLDER legal name, flagged
 * `legalNameNeedsReview`: the People team must replace it with the name on the
 * CNIC/passport, and payroll refuses to issue slips until they do.
 */
export function bootstrapNames(email: string, profile: { givenName?: string | null; familyName?: string | null; fullName?: string | null }) {
  const local = email.slice(0, email.indexOf("@"));
  const fallback = local.split(/[._-]/)[0] || local;
  const parts = (profile.fullName ?? "").trim().split(/\s+/).filter(Boolean);
  const first = profile.givenName?.trim() || parts[0] || fallback.charAt(0).toUpperCase() + fallback.slice(1);
  const last = profile.familyName?.trim() || (profile.givenName?.trim() ? "" : parts.slice(1).join(" "));
  // Unknown last name stays empty: the record is flagged, and the People form requires it.
  const full = (profile.fullName ?? "").replace(/\s+/g, " ").trim() || `${first} ${last}`.replace(/\s+/g, " ").trim();
  return { first, last, work: full || null };
}

let warnedConsumed = false;

/**
 * Provision a configured bootstrap Super Admin on its first verified Google sign-in
 * (PITFALLS A3, BUILD-CONTRACT §10). Call ONLY after the gate returned
 * `kind: "bootstrap_provision"`. Re-checks everything under a transaction-scoped advisory
 * lock, so concurrent sign-ins create exactly one employee + user (the unique constraints
 * on `employees.work_email` and `users.email` are the backstop):
 *  - each address is honoured ONCE ever (`company_settings.bootstrap_consumed_emails`):
 *    a consumed address that no longer matches a provisioned employee is refused, so a
 *    demoted / re-emailed person or a new hire given the address never becomes Super Admin;
 *  - the Owner address (first listed) bootstraps only a database with NO recorded Owner,
 *    and becomes the Owner;
 *  - any other listed address bootstraps only after the Owner address did (Owner signs in
 *    first), so nobody can pre-empt or pre-create the Owner;
 *  - employee already linked to a user (lost the race / already provisioned) → `"exists"`:
 *    the caller re-runs the normal gate, which also enforces the `sub` binding;
 *  - a user row already holds the email (orphan) → denied, never adopted;
 *  - an existing employee row without a user → user created, role left UNCHANGED (warned);
 *  - nothing exists → employee (role super_admin, minimal fields, flagged for review) + user.
 * Audited as `auth.bootstrap_super_admin`.
 */
export async function provisionBootstrapSuperAdmin(input: {
  email: string;
  givenName?: string | null;
  familyName?: string | null;
  fullName?: string | null;
  /** First configured address: becomes the Owner (only on a database with no Owner). */
  owner?: boolean;
  /** 0-based position in the configured list. */
  position?: number;
  /** The first configured address; must have bootstrapped before any other address. */
  ownerEmail?: string;
}): Promise<GateDecision | "exists"> {
  const email = input.email.trim().toLowerCase();
  const isOwnerAddress = Boolean(input.owner);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${BOOTSTRAP_LOCK}))`);
    const [emp] = await tx
      .select({ id: employees.id, userId: employees.userId, status: employees.status, role: employees.role, displayName: employees.displayName })
      .from(employees)
      .where(eq(employees.workEmail, email))
      .for("update")
      .limit(1);
    if (emp?.userId) return "exists";

    const [settings] = await tx
      .select({ owner: companySettings.ownerEmployeeId, consumed: companySettings.bootstrapConsumedEmails })
      .from(companySettings)
      .where(eq(companySettings.id, "company"))
      .for("update");
    const consumed = settings?.consumed ?? [];
    if (consumed.includes(email)) {
      if (!warnedConsumed) {
        warnedConsumed = true;
        logger.warn("a bootstrap address that was already used signed in again and was refused; remove BOOTSTRAP_SUPER_ADMIN_EMAILS from the environment");
      }
      return { ok: false, reason: "not_provisioned" };
    }
    if (isOwnerAddress) {
      if (settings?.owner) {
        logger.warn("bootstrap refused for the Owner address: an Owner is already recorded");
        return { ok: false, reason: "not_provisioned" };
      }
    } else {
      const ownerEmail = input.ownerEmail?.trim().toLowerCase();
      if (!ownerEmail || !consumed.includes(ownerEmail) || !settings?.owner) {
        logger.warn("bootstrap refused: the Owner (first listed address) has not signed in yet");
        return { ok: false, reason: settings?.owner ? "not_provisioned" : "bootstrap_owner_first" };
      }
    }

    if (emp && emp.status !== "active") return { ok: false, reason: "account_inactive" };
    const [orphan] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (orphan) {
      logger.warn("bootstrap super admin refused: a user row already holds the bootstrap email");
      return { ok: false, reason: "not_provisioned" };
    }

    let employeeId: string;
    let displayName: string;
    let role: string;
    const createdEmployee = !emp;
    if (emp) {
      employeeId = emp.id;
      displayName = emp.displayName;
      role = emp.role;
      if (emp.role !== "super_admin") {
        logger.warn({ role: emp.role }, "bootstrap email belongs to an existing employee with another role; role left unchanged");
      }
    } else {
      const names = bootstrapNames(email, input);
      const [row] = await tx
        .insert(employees)
        .values({
          employeeCode: await bootstrapEmployeeCode(tx, input.position ?? -1),
          // Placeholder LEGAL name (flagged); the Google profile name is the WORK name.
          firstName: names.first,
          lastName: names.last,
          workName: names.work,
          displayName: deriveDisplayName({ firstName: names.first, lastName: names.last, workName: names.work }),
          legalNameNeedsReview: true,
          workEmail: email,
          // Placeholders too: the People team verifies them with the legal name (same flag).
          designation: isOwnerAddress ? "Founder" : "Administrator",
          department: "Leadership",
          dateOfJoining: new Date().toISOString().slice(0, 10),
          timezone: await orgTimezone(),
          role: "super_admin",
          status: "active",
          paymentMode: "wise",
        })
        .returning({ id: employees.id, displayName: employees.displayName });
      employeeId = row.id;
      displayName = row.displayName;
      role = "super_admin";
    }
    const userId = await provisionUserForEmployee(tx, { id: employeeId, workEmail: email, displayName, userId: null });
    if (!settings) {
      await tx.insert(companySettings).values({ id: "company", name: "Your company", legalName: "Your company", contact: { email: "", phone: "", address: "", website: "" }, workspaceDomain: email.slice(email.lastIndexOf("@") + 1) }).onConflictDoNothing();
    }
    // The address is now used up, whatever happens to this person later.
    await tx
      .update(companySettings)
      .set({ bootstrapConsumedEmails: [...consumed, email] })
      .where(eq(companySettings.id, "company"));
    // Ownership is recorded only for the Owner address, for a row created here.
    let ownerRecorded = false;
    if (createdEmployee && isOwnerAddress) ownerRecorded = await recordOwnerIfUnset(tx, employeeId);
    await audit(null, "auth.bootstrap_super_admin", { type: "employee", id: employeeId }, { createdEmployee, role, ownerRecorded, legalNameNeedsReview: createdEmployee }, { tx });
    return {
      ok: true,
      kind: "bootstrap",
      employeeId,
      userId,
      bindSub: true,
      allowedEmailId: null,
      canonicalEmail: email,
      ...(role !== "super_admin" ? { bootstrapRoleKept: role } : {}),
    } satisfies GateAdmit;
  });
}

/**
 * Startup check: warn when bootstrap addresses are still configured on a database where
 * they can no longer do anything useful (all consumed, or an Owner exists and the Owner
 * address was never bootstrapped). The variable should be removed after first sign-in.
 */
export async function warnIfBootstrapConfigStale(list: readonly string[]): Promise<void> {
  if (list.length === 0) return;
  try {
    const [settings] = await db
      .select({ owner: companySettings.ownerEmployeeId, consumed: companySettings.bootstrapConsumedEmails })
      .from(companySettings)
      .where(eq(companySettings.id, "company"));
    if (!settings) return;
    const consumed = new Set(settings.consumed ?? []);
    const allUsed = list.every((e) => consumed.has(e));
    const inert = Boolean(settings.owner) && !consumed.has(list[0]);
    if (allUsed || inert) {
      logger.warn("BOOTSTRAP_SUPER_ADMIN_EMAILS is still set on a populated database; it is inert now and should be removed");
    }
  } catch {
    /* database not reachable yet: nothing to report */
  }
}

/**
 * Full Google sign-in decision: the pure gate plus, for the configured bootstrap address
 * only, first-sign-in provisioning. Returns a plain admit/deny decision.
 */
export async function admitGoogleSignIn(
  claims: GoogleClaims & { givenName?: string | null; familyName?: string | null; fullName?: string | null },
  opts: { workspaceDomain: string; bootstrapSuperAdminEmails?: readonly string[] | null; bootstrapSuperAdminEmail?: string | null },
): Promise<GateDecision> {
  const first = await evaluateGoogleSignIn(claims, opts.workspaceDomain, gateLookups, {
    bootstrapSuperAdminEmails: opts.bootstrapSuperAdminEmails,
    bootstrapSuperAdminEmail: opts.bootstrapSuperAdminEmail,
  });
  let decision: GateDecision;
  if (first.ok && first.kind === "bootstrap_provision") {
    const provisioned = await provisionBootstrapSuperAdmin({
      email: first.email,
      givenName: claims.givenName,
      familyName: claims.familyName,
      fullName: claims.fullName,
      owner: first.owner,
      position: first.position,
      ownerEmail: first.ownerEmail,
    });
    // Someone else provisioned it first: decide like any provisioned employee (sub binding included).
    decision = provisioned === "exists" ? await evaluateGoogleSignIn(claims, opts.workspaceDomain, gateLookups) : provisioned;
  } else {
    decision = first as GateDecision;
  }
  if (decision.ok && decision.kind === "primary" && decision.bootstrapRoleKept) {
    logger.warn({ role: decision.bootstrapRoleKept }, "bootstrap email signed in as an existing employee; role left unchanged");
  }
  return decision;
}

/** Create the Better Auth user for an employee (1:1). Idempotent. */
export async function provisionUserForEmployee(
  tx: DbOrTx,
  employee: { id: string; workEmail: string; displayName: string; userId: string | null },
): Promise<string> {
  if (employee.userId) return employee.userId;
  const email = employee.workEmail.toLowerCase();
  const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  const userId = existing?.id ?? newId();
  if (!existing) {
    await tx.insert(users).values({ id: userId, email, name: employee.displayName, emailVerified: true });
  }
  await tx.update(employees).set({ userId }).where(eq(employees.id, employee.id));
  return userId;
}

/**
 * Delete every session of a user (AUTH-05). Returns the number revoked. Connected browsers
 * (the Chrome extension, EXT-02) are disconnected in the same transaction: deactivation and
 * every sign-in identity change end them too.
 */
export async function revokeAllSessions(tx: DbOrTx, userId: string): Promise<number> {
  await revokeGrantsForUser(tx, userId);
  const deleted = await tx.delete(sessions).where(eq(sessions.userId, userId)).returning({ id: sessions.id });
  const ids = deleted.map((d) => d.id);
  if (ids.length > 0) {
    // End any open "view as" on those sessions (matched by the deleted ids: the sessions
    // rows are gone by now, so a sub-select on `sessions` would match nothing).
    const ended = await tx
      .update(viewAsSessions)
      .set({ endedAt: new Date() })
      .where(and(isNull(viewAsSessions.endedAt), inArray(viewAsSessions.sessionId, ids)))
      .returning({ target: viewAsSessions.targetEmployeeId, impersonator: viewAsSessions.impersonatorId });
    for (const e of ended) {
      await audit(null, "impersonate.stop", { type: "employee", id: e.target }, { impersonatorId: e.impersonator, via: "sessions_revoked" }, { tx, sensitive: true });
    }
  }
  return deleted.length;
}

/**
 * Clear the PRIMARY Google binding of a user (the `accounts` row whose sub is not bound to
 * one of the employee's alternate emails), so a changed work email binds its own Google
 * account on the next verified sign-in. Returns the number of bindings removed.
 */
export async function clearPrimaryGoogleBinding(tx: DbOrTx, employeeId: string, userId: string): Promise<number> {
  const alternates = await tx
    .select({ sub: allowedEmails.googleSub })
    .from(allowedEmails)
    .where(and(eq(allowedEmails.employeeId, employeeId), sql`${allowedEmails.googleSub} IS NOT NULL`));
  const altSubs = alternates.map((a) => a.sub).filter((s): s is string => Boolean(s));
  const removed = await tx
    .delete(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "google"), altSubs.length ? notInArray(accounts.accountId, altSubs) : undefined))
    .returning({ id: accounts.id });
  return removed.length;
}

async function countActiveSuperAdmins(tx: DbOrTx): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(employees)
    .where(and(eq(employees.role, "super_admin"), eq(employees.status, "active")));
  return r?.n ?? 0;
}

/**
 * Deactivate an employee's access (AUTH-05): status → inactive, all sessions deleted in
 * the same transaction, audit entry. `requireActor()` also re-checks status on every
 * request, so even a cached cookie is refused immediately.
 */
export async function deactivateEmployee(actor: Actor, employeeId: string, reason: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  if (employeeId === actor.employeeId) throw new DomainError("You cannot deactivate your own account.");
  return db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId)).for("update").limit(1);
    if (!emp) throw new NotFoundError("Employee not found.");
    // Owner rules (BUILD-CONTRACT §10): the Owner is never deactivated; only the Owner
    // deactivates another Super Admin.
    await assertOwnerRules(tx, actor, emp, "deactivate");
    // Rank guard (PITFALLS A6): an Admin cannot deactivate a peer Admin.
    assertOutranks(actor, emp);
    if (emp.role === "super_admin") {
      if (actor.role !== "super_admin") throw new ForbiddenError("Only a Super Admin can deactivate a Super Admin.");
      if (emp.status === "active" && (await countActiveSuperAdmins(tx)) <= 1) {
        throw new DomainError("You cannot deactivate the last active Super Admin.");
      }
    }
    await tx.update(employees).set({ status: "inactive", deactivatedAt: new Date() }).where(eq(employees.id, employeeId));
    const revoked = emp.userId ? await revokeAllSessions(tx, emp.userId) : 0;
    await audit(actor, "employee.deactivate", { type: "employee", id: employeeId }, { reason, sessionsRevoked: revoked }, { tx });
    await publish(tx, `employee:${employeeId}`, { type: "session.revoked" });
    return { sessionsRevoked: revoked };
  });
}

export async function reactivateEmployee(actor: Actor, employeeId: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
    if (!emp) throw new NotFoundError("Employee not found.");
    if (emp.role === "super_admin" && actor.role !== "super_admin") throw new ForbiddenError();
    // Only the Owner deactivates a Super Admin, so only the Owner undoes it (§10).
    await assertOwnerRules(tx, actor, emp, "reactivate");
    assertOutranks(actor, emp);
    await tx.update(employees).set({ status: "active", deactivatedAt: null }).where(eq(employees.id, employeeId));
    await audit(actor, "employee.reactivate", { type: "employee", id: employeeId }, {}, { tx });
  });
}

/**
 * An alternate sign-in email is an ACCESS change (whoever controls that Google account can
 * sign in as the person): Super Admin records only by a Super Admin, and the §10 sign-in
 * rule (a Super Admin's sign-in identity is Owner-only; the Owner's is the Owner's own).
 */
async function assertCanChangeSignIn(tx: DbOrTx, actor: Actor, target: { id: string; role: string }) {
  if (target.role === "super_admin" && actor.role !== "super_admin" && actor.kind !== "system") {
    throw new ForbiddenError("Only a Super Admin can change a Super Admin’s record.");
  }
  await assertOwnerRules(tx, actor, target, "edit");
  await assertOwnerRules(tx, actor, target, "signin");
}

/**
 * Admin allowlists an alternate Google email for an employee (AUTH-03). Whoever controls
 * that Google account signs in AS the person, so this is guarded like handing out their
 * whole access (`assertCanControlSignIn`: the actor outranks them and already holds every
 * permission they have; Super Admins exempt), and the person and every Super Admin are
 * always told (in-app and by email, in the same transaction).
 */
export async function addAllowedEmail(actor: Actor, input: { employeeId: string; email: string; note?: string }) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const email = normalizeEmail(input.email);
  return db.transaction(async (tx) => {
    const [emp] = await tx
      .select({ id: employees.id, workEmail: employees.workEmail, role: employees.role, displayName: employees.displayName })
      .from(employees)
      .where(eq(employees.id, input.employeeId))
      .for("update");
    if (!emp) throw new NotFoundError("Employee not found.");
    await assertCanChangeSignIn(tx, actor, emp);
    await assertCanControlSignIn(tx, actor, emp);
    if (emp.workEmail === email) throw new DomainError("That is already the employee's work email.");
    const [dupe] = await tx
      .select({ id: allowedEmails.id })
      .from(allowedEmails)
      .where(and(eq(allowedEmails.email, email), isNull(allowedEmails.revokedAt)));
    if (dupe) throw new ConflictError("That email is already allowlisted.");
    const [row] = await tx
      .insert(allowedEmails)
      .values({ employeeId: emp.id, email, note: input.note ?? null, addedBy: actor.employeeId })
      .returning();
    await audit(actor, "auth.allowlist.add", { type: "employee", id: emp.id }, { allowedEmailId: row.id }, { tx, sensitive: true });
    await notify(
      {
        to: [emp.id],
        type: "system.access_changed",
        title: "A personal Google account can now sign in as you",
        body: `${row.email} was added as an alternate sign-in by ${actor.name}. Tell a Super Admin straight away if you did not ask for this.`,
        href: "/profile",
        actorId: actor.employeeId,
        email: true,
      },
      tx,
    );
    const superAdmins = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.role, "super_admin"), eq(employees.status, "active")));
    await notify(
      {
        to: superAdmins.map((s) => s.id).filter((id) => id !== emp.id),
        type: "system.access_changed",
        title: `Alternate sign-in added for ${emp.displayName}`,
        body: `${actor.name} allowed ${row.email} to sign in as ${emp.displayName}. Revoke it from Admin › Access if this was not expected.`,
        href: "/admin/access",
        entity: { type: "employee", id: emp.id },
        actorId: actor.employeeId,
        email: true,
      },
      tx,
    );
    return row;
  });
}

/** Revoke an alternate email: removes its Google binding and signs the user out everywhere. */
export async function revokeAllowedEmail(actor: Actor, allowedEmailId: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(allowedEmails).where(eq(allowedEmails.id, allowedEmailId));
    if (!row) throw new NotFoundError();
    const [emp] = await tx
      .select({ id: employees.id, userId: employees.userId, role: employees.role })
      .from(employees)
      .where(eq(employees.id, row.employeeId))
      .for("update");
    if (!emp) throw new NotFoundError("Employee not found.");
    await assertCanChangeSignIn(tx, actor, emp);
    // Revoking signs the person out everywhere: never on a peer or someone ranked above.
    if (emp.id !== actor.employeeId) assertOutranks(actor, emp);
    if (row.revokedAt) return;
    await tx.update(allowedEmails).set({ revokedAt: new Date(), revokedBy: actor.employeeId }).where(eq(allowedEmails.id, row.id));
    if (row.googleSub) {
      await tx.delete(accounts).where(and(eq(accounts.providerId, "google"), eq(accounts.accountId, row.googleSub)));
    }
    const revoked = emp?.userId ? await revokeAllSessions(tx, emp.userId) : 0;
    await audit(actor, "auth.allowlist.revoke", { type: "employee", id: row.employeeId }, { allowedEmailId, sessionsRevoked: revoked }, { tx });
  });
}

export async function listAllowedEmails(actor: Actor, employeeId: string) {
  authorize(actor, "people.manage");
  return db.select().from(allowedEmails).where(eq(allowedEmails.employeeId, employeeId)).orderBy(allowedEmails.createdAt);
}

export async function listSignInAttempts(actor: Actor, limit = 100) {
  authorize(actor, "audit.read");
  return db.select().from(signInAttempts).orderBy(sql`${signInAttempts.createdAt} DESC`).limit(limit);
}

/** Employees available on the dev sign-in screen (dev only; guarded by the caller). */
export async function listDevLoginEmployees() {
  return db
    .select({
      id: employees.id,
      name: employees.displayName,
      email: employees.workEmail,
      role: employees.role,
      designation: employees.designation,
      code: employees.employeeCode,
      timezone: employees.timezone,
    })
    .from(employees)
    .where(eq(employees.status, "active"))
    .orderBy(employees.employeeCode);
}
