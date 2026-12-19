/**
 * Google sign-in gate (AUTH-01..04, SUMMARY decision #9, PITFALLS A1–A3).
 * PURE decision logic over injected lookups so it is exhaustively unit-tested.
 *
 * Rules:
 *  - `email_verified` must be true for every identity.
 *  - Primary-domain identities: the ID-token `hd` claim must equal the Workspace domain
 *    (case-insensitive) — the email suffix alone is never trusted — and a pre-provisioned
 *    ACTIVE employee with that work email must exist.
 *  - Alternate identities: an admin allowlist row (not revoked) for the normalized email;
 *    bound to the Google `sub` on first sign-in; afterwards a different `sub` is rejected.
 *  - Bootstrap (PITFALLS A3): the configured addresses (`BOOTSTRAP_SUPER_ADMIN_EMAILS`,
 *    comma-separated, first = Owner; `BOOTSTRAP_SUPER_ADMIN_EMAIL` is a single-address
 *    alias) may each be provisioned as Super Admin on their first sign-in, and only on the
 *    primary path (verified email, matching `hd` claim) when no employee/user exists for it
 *    yet. Matching is exact and case-insensitive (no +tag/dot folding); a malformed list is
 *    inert. The gate only DECIDES eligibility (`kind: "bootstrap_provision"`); the identity
 *    service re-checks under a lock and creates the rows. An existing employee is never
 *    escalated. The service additionally enforces, under a lock, that the Owner address
 *    signs in first, that each address is honoured ONCE ever (a persistent "consumed"
 *    marker), and that the Owner address only bootstraps a database with no Owner.
 *  - Nobody else gets in. No open sign-up, no implicit linking.
 */
import { APP_NAME } from "@/config/brand";

export interface GoogleClaims {
  sub: string;
  email: string | null | undefined;
  emailVerified: boolean | string | null | undefined;
  hd?: string | null;
}

export interface GateEmployee {
  id: string;
  userId: string | null;
  status: "active" | "inactive" | "archived";
  workEmail: string;
  /** Used only to warn when the bootstrap address belongs to an employee with another role. */
  role?: string;
}

export interface GateAllowedEmail {
  id: string;
  employeeId: string;
  email: string;
  googleSub: string | null;
}

export interface GateLookups {
  findEmployeeByWorkEmail(email: string): Promise<GateEmployee | null>;
  findEmployeeById(id: string): Promise<GateEmployee | null>;
  /** Active (non-revoked) allowlist row by normalized email. */
  findActiveAllowedEmail(email: string): Promise<GateAllowedEmail | null>;
  /** Allowlist row (revoked or not) bound to this Google sub. */
  findAllowedEmailBySub(sub: string): Promise<(GateAllowedEmail & { revoked: boolean }) | null>;
  /** The Google `sub` already linked to a user, if any. */
  findGoogleSubForUser(userId: string): Promise<string | null>;
}

export type DenyReason =
  | "missing_claims"
  | "email_unverified"
  | "hd_mismatch"
  | "not_provisioned"
  | "not_allowlisted"
  | "allowlist_revoked"
  | "account_inactive"
  | "sub_mismatch"
  /** A non-Owner bootstrap address signed in before the Owner (first listed address). */
  | "bootstrap_owner_first";

/** An admitted identity bound to a provisioned employee + user. */
export interface GateAdmit {
  ok: true;
  /** "bootstrap" is produced by the identity service after it provisioned the Super Admin. */
  kind: "primary" | "alternate" | "bootstrap";
  employeeId: string;
  userId: string;
  /** True on the first successful sign-in for this identity: bind `sub`. */
  bindSub: boolean;
  allowedEmailId: string | null;
  canonicalEmail: string;
  /** Set when the bootstrap address signed in as an existing employee whose role was NOT changed. */
  bootstrapRoleKept?: string;
}

/**
 * The verified primary identity is the configured bootstrap address and nothing is
 * provisioned for it yet: the caller must provision (see `admitGoogleSignIn`).
 */
export interface GateBootstrap {
  ok: true;
  kind: "bootstrap_provision";
  email: string;
  /** True for the FIRST configured address: it becomes the Owner if none is recorded. */
  owner: boolean;
  /** 0-based position in the configured list (Owner = 0); drives the preferred employee code. */
  position: number;
  /** The first configured address (the Owner's). */
  ownerEmail: string;
  /** An existing (active) employee row without a user, if any; its role is kept. */
  existingEmployeeId: string | null;
}

export interface GateDeny {
  ok: false;
  reason: DenyReason;
}

export type GateDecision = GateAdmit | GateDeny;

export interface GateOptions {
  /** Parsed `BOOTSTRAP_SUPER_ADMIN_EMAILS` (see `parseBootstrapEmails`); first = Owner. */
  bootstrapSuperAdminEmails?: readonly string[] | null;
  /** Legacy single address; used only when `bootstrapSuperAdminEmails` is empty. */
  bootstrapSuperAdminEmail?: string | null;
}

/** Strict shape for a configured bootstrap address: no `+tags`, quotes, spaces or display names. */
const BOOTSTRAP_EMAIL_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/**
 * Parse `BOOTSTRAP_SUPER_ADMIN_EMAILS` (comma-separated, first = Owner), falling back to the
 * single-address alias `BOOTSTRAP_SUPER_ADMIN_EMAIL`. Lowercased and de-duplicated (first
 * occurrence wins). If ANY entry is malformed the whole configuration is inert (`[]`):
 * a typo must never silently shift who becomes the Owner.
 */
export function parseBootstrapEmails(list: string | null | undefined, single?: string | null): string[] {
  const raw = list && list.trim() ? list : single && single.trim() ? single : "";
  if (!raw.trim()) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const e = part.trim().toLowerCase();
    if (!e) continue;
    if (!BOOTSTRAP_EMAIL_RE.test(e)) return [];
    if (!out.includes(e)) out.push(e);
  }
  return out;
}

function bootstrapList(options: GateOptions): readonly string[] {
  if (options.bootstrapSuperAdminEmails?.length) return options.bootstrapSuperAdminEmails;
  return parseBootstrapEmails(null, options.bootstrapSuperAdminEmail);
}

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/**
 * Lowercase + trim; for gmail.com/googlemail.com drop dots in the local part (Gmail
 * ignores them) and fold googlemail → gmail. `+tags` are NOT stripped: we match exactly
 * what the admin allowlisted.
 */
export function normalizeEmail(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return e;
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replace(/\./g, "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

function verified(v: GoogleClaims["emailVerified"]): boolean {
  return v === true || v === "true";
}

/** True when `email` is exactly a configured bootstrap address (case-insensitive; no +tag/dot folding). */
export function isBootstrapEmail(email: string | null | undefined, bootstrap: string | readonly string[] | null | undefined): boolean {
  if (!email || !bootstrap) return false;
  const list = typeof bootstrap === "string" ? [bootstrap] : bootstrap;
  const e = email.trim().toLowerCase();
  return list.some((b) => {
    const x = b.trim().toLowerCase();
    return x.length > 0 && x.includes("@") && e === x;
  });
}

export async function evaluateGoogleSignIn(
  claims: GoogleClaims,
  workspaceDomain: string,
  lookups: GateLookups,
): Promise<GateDecision>;
export async function evaluateGoogleSignIn(
  claims: GoogleClaims,
  workspaceDomain: string,
  lookups: GateLookups,
  options: GateOptions,
): Promise<GateDecision | GateBootstrap>;
export async function evaluateGoogleSignIn(
  claims: GoogleClaims,
  workspaceDomain: string,
  lookups: GateLookups,
  options: GateOptions = {},
): Promise<GateDecision | GateBootstrap> {
  if (!claims.sub || !claims.email) return { ok: false, reason: "missing_claims" };
  if (!verified(claims.emailVerified)) return { ok: false, reason: "email_unverified" };

  const domain = workspaceDomain.toLowerCase();
  const email = claims.email.trim().toLowerCase();
  const hd = claims.hd?.toLowerCase() ?? null;

  // 1. An identity already bound to an alternate allowlist entry authenticates by `sub`.
  const boundAlt = await lookups.findAllowedEmailBySub(claims.sub);
  if (boundAlt) {
    if (boundAlt.revoked) return { ok: false, reason: "allowlist_revoked" };
    const emp = await lookups.findEmployeeById(boundAlt.employeeId);
    if (!emp || !emp.userId) return { ok: false, reason: "not_provisioned" };
    if (emp.status !== "active") return { ok: false, reason: "account_inactive" };
    return {
      ok: true,
      kind: "alternate",
      employeeId: emp.id,
      userId: emp.userId,
      bindSub: false,
      allowedEmailId: boundAlt.id,
      canonicalEmail: emp.workEmail,
    };
  }

  // 2. Primary Workspace path: decided by the verified hd CLAIM, never the suffix alone.
  // No Workspace domain configured (GOOGLE_WORKSPACE_DOMAIN unset): only the allowlist path exists.
  const claimsDomainEmail = domain !== "" && emailDomain(email) === domain;
  if (domain !== "" && (claimsDomainEmail || hd === domain)) {
    if (hd !== domain || !claimsDomainEmail) return { ok: false, reason: "hd_mismatch" };
    const emp = await lookups.findEmployeeByWorkEmail(email);
    const list = bootstrapList(options);
    const bootstrap = isBootstrapEmail(email, list);
    if (bootstrap && (!emp || !emp.userId)) {
      if (emp && emp.status !== "active") return { ok: false, reason: "account_inactive" };
      return {
        ok: true,
        kind: "bootstrap_provision",
        email,
        owner: list[0].trim().toLowerCase() === email,
        position: list.findIndex((b) => b.trim().toLowerCase() === email),
        ownerEmail: list[0].trim().toLowerCase(),
        existingEmployeeId: emp?.id ?? null,
      };
    }
    if (!emp || !emp.userId) return { ok: false, reason: "not_provisioned" };
    if (emp.status !== "active") return { ok: false, reason: "account_inactive" };
    const existingSub = await lookups.findGoogleSubForUser(emp.userId);
    if (existingSub && existingSub !== claims.sub) {
      // The work email moved to a different Google account: refuse and alert.
      return { ok: false, reason: "sub_mismatch" };
    }
    return {
      ok: true,
      kind: "primary",
      employeeId: emp.id,
      userId: emp.userId,
      bindSub: !existingSub,
      allowedEmailId: null,
      canonicalEmail: emp.workEmail,
      // Never escalate: the bootstrap address only ever provisions; an existing role stays.
      ...(bootstrap && emp.role && emp.role !== "super_admin" ? { bootstrapRoleKept: emp.role } : {}),
    };
  }

  // 3. Alternate (non-domain) path: explicit admin allowlist only.
  const allowed = await lookups.findActiveAllowedEmail(normalizeEmail(email));
  if (!allowed) return { ok: false, reason: "not_allowlisted" };
  if (allowed.googleSub && allowed.googleSub !== claims.sub) return { ok: false, reason: "sub_mismatch" };
  const emp = await lookups.findEmployeeById(allowed.employeeId);
  if (!emp || !emp.userId) return { ok: false, reason: "not_provisioned" };
  if (emp.status !== "active") return { ok: false, reason: "account_inactive" };
  return {
    ok: true,
    kind: "alternate",
    employeeId: emp.id,
    userId: emp.userId,
    bindSub: !allowed.googleSub,
    allowedEmailId: allowed.id,
    canonicalEmail: emp.workEmail,
  };
}

export const DENY_MESSAGES: Record<DenyReason, string> = {
  missing_claims: "Google did not return a verified identity.",
  email_unverified: "This Google account's email address is not verified.",
  hd_mismatch: `This account is not managed by the company's Google Workspace.`,
  not_provisioned: `There is no ${APP_NAME} account for this email yet.`,
  not_allowlisted: `This Google account has not been approved for ${APP_NAME}.`,
  allowlist_revoked: "Access for this Google account has been revoked.",
  account_inactive: `This ${APP_NAME} account has been deactivated.`,
  sub_mismatch: "This email is linked to a different Google account.",
  bootstrap_owner_first: `The company Owner must sign in to ${APP_NAME} first.`,
};
