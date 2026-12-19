import "server-only";

/**
 * Connected devices (EXT-01, EXT-02): the Connect handshake, portal-owned opaque tokens and
 * revocation. Owner: EXTENSION.
 *
 * Why not a Better Auth plugin: `bearer` turns ANY session token into the session cookie for
 * every Better Auth call, so `getActor()` (which calls `auth.api.getSession`) would accept it on
 * every portal route, unscoped; `jwt` cannot be revoked before it expires; `one-time-token` and
 * `oauth-popup` hand over a full session token; `device-authorization` issues session tokens too.
 * Here a token reaches /api/ext/v1 only, is looked up in the database on every call (revocation
 * and deactivation bite on the next request) and becomes an Actor clamped to its scopes
 * (`clampToScopes`), so pricing, payroll, people management and the like stay out of reach
 * whatever the person's role.
 *
 * Flow: the Connect page (a normal Google-signed-in portal session) calls `createConnectCode`
 * and hands the one-time code to the extension (`chrome.runtime.sendMessage`); the extension
 * swaps code + PKCE verifier at POST /api/ext/v1/token (`exchangeConnectCode`) for a 15-minute
 * access token and a refresh token that rotates on every use (`refreshConnection`); a used
 * refresh token presented again, however soon, disconnects the browser (the extension makes
 * refresh single-flight with a Web Lock in its background worker, so it never races itself).
 *
 * Connect needs a recent sign-in (`CONNECT_FRESH_SIGN_IN_MS`), and the person is told (in-app and
 * by email) whenever a browser connects or is disconnected for safety.
 *
 * The extension id and Origin checks route requests to the right connection; they do not prove
 * which extension is calling (an unpacked copy can carry any public manifest key). PKCE, the
 * state and the person's own click on Connect are the controls that do.
 */
import { and, asc, desc, eq, gt, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { EXT_LIFETIMES, EXT_SCOPE_DESCRIPTIONS, type ExtScope, type TokenResponse } from "@/contracts/ext";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, can } from "@/platform/authz/policy";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import type { Actor } from "@/platform/authz/actor";
import { AppError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { employees } from "@/modules/org/schema";
import { sessions } from "@/modules/identity/schema";
import { extensionIdFromOrigin, isAllowedExtensionId, resolveDeviceLabel, sessionFreshForConnect } from "./config";
import { extErrors, ExtError } from "./errors";
import { hit } from "./rate-limit";
import { revokeGrants } from "./revoke";
import { clampToScopes, parseScopes } from "./scopes";
import { extensionConnectCodes, extensionGrants, extensionTokens, type ExtensionGrant, type GrantRevokeReason } from "./schema";
import { hashToken, mintToken, tokenKind, verifyPkce } from "./tokens";

/** `last_used_at` is written at most this often per connection (it is not an audit trail). */
const TOUCH_EVERY_MS = 60_000;
/** Expired token and code rows are deleted this long after they expire. */
const PURGE_AFTER_MS = 24 * 60 * 60_000;

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  /** The request's Origin header (`chrome-extension://<id>` from the extension). */
  origin: string | null;
}

const addMs = (d: Date, ms: number) => new Date(d.getTime() + ms);
const minDate = (a: Date, b: Date) => (a.getTime() <= b.getTime() ? a : b);
const seconds = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 1000));

/** Is this actor a person signed in to the portal itself (not a job, not "view as", not a connected browser)? */
function assertPortalSession(actor: Actor) {
  assertWritable(actor);
  if (actor.kind !== "user" || !actor.sessionId || !actor.userId || actor.via || actor.impersonator) {
    throw new ForbiddenError("Connect a browser from your own signed-in portal session.");
  }
}

/**
 * The Origin must be the extension the code or connection belongs to (when the request carries
 * one). This routes; it is not authentication (see the header). With `grantId`, a mismatch means
 * a VALID token arrived from another extension: a sign of token theft, so it is logged.
 */
function assertOriginMatches(origin: string | null, extensionId: string, grantId?: string) {
  if (!origin) return;
  if (extensionIdFromOrigin(origin) !== extensionId || !isAllowedExtensionId(extensionId)) {
    if (grantId) logger.warn({ grantId, origin: origin.slice(0, 80) }, "extension token presented from another origin");
    throw extErrors.originNotAllowed();
  }
}

/** When the portal session behind `actor` was signed in (its Better Auth session row), or null. */
async function sessionSignedInAt(sessionId: string | null): Promise<Date | null> {
  if (!sessionId) return null;
  const [s] = await db.select({ createdAt: sessions.createdAt }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  return s?.createdAt ?? null;
}

/** Must this person sign in again before connecting a browser (the Connect page asks first)? */
export async function connectNeedsFreshSignIn(actor: Actor, now: Date = new Date()): Promise<boolean> {
  return !sessionFreshForConnect(await sessionSignedInAt(actor.sessionId), now);
}

/** Security notice to the browser's owner (in-app + email; cannot be muted). Never fails the caller. */
async function noticeToOwner(
  employeeId: string,
  input: { type: "device.connected" | "device.disconnected_for_safety"; title: string; body: string; grantId: string },
  conn: DbOrTx = db,
): Promise<void> {
  try {
    await notify(
      {
        to: [employeeId],
        type: input.type,
        title: input.title,
        body: input.body,
        href: "/settings/devices",
        entity: { type: "extension_grant", id: input.grantId },
        actorId: null,
        dedupeKey: `${input.type}:${input.grantId}`,
      },
      conn,
    );
  } catch (err) {
    logger.error({ err, grantId: input.grantId, type: input.type }, "could not send a connected-device notice");
  }
}

/** Plain-language "where" for a notice: device label and, when known, the IP. */
function whereText(deviceLabel: string, ip: string | null): string {
  return ip ? `${deviceLabel} (IP address ${ip})` : deviceLabel;
}

// ------------------------------------------------------------------ Connect page (portal session)

export interface ConnectCodeInput {
  extensionId: string;
  /** PKCE S256 challenge (validated by `extConnectQuery`). */
  challenge: string;
  device?: string | null;
  scope?: string | null;
}

export interface ConnectCode {
  code: string;
  expiresAt: Date;
  scopes: ExtScope[];
  deviceLabel: string;
}

/**
 * The person clicked Connect on /connect/extension (EXT-01). Mints a one-time code (60 s) bound
 * to the extension id, the PKCE challenge and this person. Only a real portal session may do
 * this, never "view as" or another connected browser.
 */
export async function createConnectCode(actor: Actor, input: ConnectCodeInput, meta: { userAgent: string | null }): Promise<ConnectCode> {
  assertPortalSession(actor);
  const extensionId = input.extensionId.trim().toLowerCase();
  if (!isAllowedExtensionId(extensionId)) {
    throw new DomainError("This extension can’t connect to the portal. Install the Chrome extension from the Chrome Web Store, or ask your admin.");
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.challenge)) throw new DomainError("This connect link isn’t complete. Press Connect in the extension again.");
  const limited = hit("connectEmployee", actor.employeeId);
  if (limited) throw new AppError("RATE_LIMITED", `Too many connect attempts. Wait ${Math.ceil(limited / 60)} minutes and try again.`);
  const now = new Date();
  // A recent sign-in, not just a live session cookie (the Connect page asks for it first).
  if (await connectNeedsFreshSignIn(actor, now)) {
    await audit(actor, "device.connect.approve", { type: "employee", id: actor.employeeId }, { extensionId, reason: "stale_sign_in" }, { outcome: "denied" });
    throw new ForbiddenError("Sign in again to connect a browser. Reload this page to continue.");
  }
  const scopes = parseScopes(input.scope);
  const deviceLabel = resolveDeviceLabel(input.device, meta.userAgent);
  const { token: code, hash } = mintToken("code");
  const expiresAt = addMs(now, EXT_LIFETIMES.connectCodeSeconds * 1000);
  await db.transaction(async (tx) => {
    await tx.insert(extensionConnectCodes).values({
      codeHash: hash,
      employeeId: actor.employeeId,
      userId: actor.userId!,
      sessionId: actor.sessionId,
      extensionId,
      deviceLabel,
      scopes,
      codeChallenge: input.challenge,
      expiresAt,
    });
    await audit(actor, "device.connect.approve", { type: "employee", id: actor.employeeId }, { extensionId, deviceLabel, scopes }, { tx });
  });
  return { code, expiresAt, scopes, deviceLabel };
}

/**
 * What became of a code this person minted (the Connect page waits for the extension to swap
 * it): "connected" once the extension holds tokens, "failed" when the swap was refused (PKCE,
 * origin, deactivation), "expired" after 60 s unused, else "waiting". Other people's codes read
 * as "expired".
 */
export async function connectCodeStatus(actor: Actor, code: string, now: Date = new Date()): Promise<"waiting" | "connected" | "failed" | "expired"> {
  if (tokenKind(code) !== "code") return "expired";
  const [row] = await db
    .select({ employeeId: extensionConnectCodes.employeeId, usedAt: extensionConnectCodes.usedAt, grantId: extensionConnectCodes.grantId, expiresAt: extensionConnectCodes.expiresAt })
    .from(extensionConnectCodes)
    .where(eq(extensionConnectCodes.codeHash, hashToken(code)))
    .limit(1);
  if (!row || row.employeeId !== actor.employeeId) return "expired";
  if (row.grantId) return "connected";
  if (row.usedAt) return "failed";
  return row.expiresAt <= now ? "expired" : "waiting";
}

/** Plain-English lines for the Connect page and Connected devices ("What it can do"). */
export function describeScopes(scopes: readonly string[]): string[] {
  return parseScopes(scopes.length ? scopes : ["__none__"]).map((s) => EXT_SCOPE_DESCRIPTIONS[s]);
}

// ------------------------------------------------------------------ tokens (POST /api/ext/v1/token)

async function mintPair(tx: DbOrTx, grant: Pick<ExtensionGrant, "id" | "expiresAt">, opts: { familyId: string; parentId: string | null; now: Date }) {
  const access = mintToken("access");
  const refresh = mintToken("refresh");
  const accessExpiresAt = minDate(addMs(opts.now, EXT_LIFETIMES.accessTokenSeconds * 1000), grant.expiresAt);
  const refreshExpiresAt = minDate(addMs(opts.now, EXT_LIFETIMES.refreshTokenSeconds * 1000), grant.expiresAt);
  await tx.insert(extensionTokens).values([
    { grantId: grant.id, kind: "access", tokenHash: access.hash, familyId: opts.familyId, parentId: opts.parentId, expiresAt: accessExpiresAt },
    { grantId: grant.id, kind: "refresh", tokenHash: refresh.hash, familyId: opts.familyId, parentId: opts.parentId, expiresAt: refreshExpiresAt },
  ]);
  return { access: access.token, refresh: refresh.token, accessExpiresAt, refreshExpiresAt };
}

function tokenResponse(grant: Pick<ExtensionGrant, "id" | "scopes">, pair: Awaited<ReturnType<typeof mintPair>>, now: Date): TokenResponse {
  return {
    token_type: "Bearer",
    access_token: pair.access,
    expires_in: seconds(now, pair.accessExpiresAt),
    refresh_token: pair.refresh,
    refresh_expires_in: seconds(now, pair.refreshExpiresAt),
    scope: grant.scopes.join(" "),
    grant_id: grant.id,
  };
}

async function activeEmployee(conn: DbOrTx, employeeId: string, userId: string): Promise<boolean> {
  const [e] = await conn.select({ status: employees.status, userId: employees.userId }).from(employees).where(eq(employees.id, employeeId)).limit(1);
  return Boolean(e && e.status === "active" && e.userId === userId);
}

const invalidCode = () => extErrors.invalidGrant("This connect code is no longer valid. Press Connect in the extension again.");
const invalidRefresh = () => extErrors.invalidGrant("This browser’s sign-in is no longer valid. Connect it to the portal again.");

/**
 * grant_type=authorization_code: the extension swaps the Connect code and its PKCE verifier for
 * tokens. Single use: a replayed code disconnects whatever it already connected (RFC 6749 §4.1.2).
 * A failed PKCE check burns the code.
 */
export async function exchangeConnectCode(input: { code: string; verifier: string }, meta: RequestMeta, now: Date = new Date()): Promise<TokenResponse> {
  if (tokenKind(input.code) !== "code") throw invalidCode();
  const hash = hashToken(input.code);
  type Connected = { employeeId: string; grantId: string; deviceLabel: string };
  type Outcome = { ok: TokenResponse; connected: Connected } | { replay: string | null } | { fail: ExtError };
  const outcome: Outcome = await db.transaction(async (tx): Promise<Outcome> => {
    const [code] = await tx.select().from(extensionConnectCodes).where(eq(extensionConnectCodes.codeHash, hash)).for("update").limit(1);
    if (!code) return { fail: invalidCode() };
    /**
     * A refused swap is a sign of an intercepted code or a forged request: audited (denied,
     * sensitive) and logged, in this transaction, which commits the burnt code with it.
     */
    const deny = async (reason: string, fail: ExtError): Promise<Outcome> => {
      await audit(
        null,
        "device.connect",
        { type: "employee", id: code.employeeId },
        { reason, extensionId: code.extensionId, origin: meta.origin?.slice(0, 80) ?? null, ip: meta.ip },
        { tx, outcome: "denied", sensitive: true },
      );
      logger.warn({ employeeId: code.employeeId, extensionId: code.extensionId, reason }, "extension connect refused");
      return { fail };
    };
    if (code.usedAt) {
      await deny("code_replayed", invalidCode());
      return { replay: code.grantId };
    }
    // Burn the code before any other check: every code gets exactly one attempt.
    await tx.update(extensionConnectCodes).set({ usedAt: now }).where(eq(extensionConnectCodes.id, code.id));
    if (code.expiresAt <= now) return deny("code_expired", invalidCode());
    try {
      assertOriginMatches(meta.origin, code.extensionId);
    } catch (e) {
      return deny("origin_mismatch", e as ExtError);
    }
    if (!isAllowedExtensionId(code.extensionId)) return deny("extension_not_allowed", extErrors.originNotAllowed());
    if (!verifyPkce(input.verifier, code.codeChallenge)) return deny("pkce_mismatch", extErrors.invalidGrant("The connect check failed. Press Connect in the extension again."));
    if (!(await activeEmployee(tx, code.employeeId, code.userId))) return deny("account_inactive", extErrors.accountInactive());
    const person = await loadActorForEmployee(code.employeeId, { userId: code.userId, sessionId: null });
    if (!person) return deny("account_inactive", extErrors.accountInactive());

    const [grant] = await tx
      .insert(extensionGrants)
      .values({
        employeeId: code.employeeId,
        userId: code.userId,
        extensionId: code.extensionId,
        deviceLabel: code.deviceLabel,
        scopes: parseScopes(code.scopes),
        expiresAt: addMs(now, EXT_LIFETIMES.grantMaxAgeSeconds * 1000),
        lastUsedAt: now,
        lastIp: meta.ip,
        lastUserAgent: meta.userAgent?.slice(0, 300) ?? null,
      })
      .returning();
    await tx.update(extensionConnectCodes).set({ grantId: grant.id }).where(eq(extensionConnectCodes.id, code.id));
    const pair = await mintPair(tx, grant, { familyId: grant.id, parentId: null, now });
    await audit(
      person,
      "device.connect",
      { type: "extension_grant", id: grant.id },
      { via: "extension", grantId: grant.id, extensionId: grant.extensionId, deviceLabel: grant.deviceLabel, scopes: grant.scopes },
      { tx },
    );
    await tx.delete(extensionConnectCodes).where(lt(extensionConnectCodes.expiresAt, new Date(now.getTime() - PURGE_AFTER_MS)));
    return { ok: tokenResponse(grant, pair, now), connected: { employeeId: grant.employeeId, grantId: grant.id, deviceLabel: grant.deviceLabel } };
  });
  if ("ok" in outcome) {
    const c = outcome.connected;
    await noticeToOwner(c.employeeId, {
      type: "device.connected",
      grantId: c.grantId,
      title: "The Chrome extension was connected to your account",
      body: `Connected on ${whereText(c.deviceLabel, meta.ip)}. If this wasn’t you, disconnect it in Connected devices and tell your admin.`,
    });
    return outcome.ok;
  }
  if ("fail" in outcome) throw outcome.fail;
  // A code used twice: whoever holds it now may have intercepted it. Disconnect what it connected.
  if (outcome.replay) await disconnectForSafety(outcome.replay, "code_reuse", meta, now);
  logger.warn({ grantId: outcome.replay }, "extension connect code replayed");
  throw invalidCode();
}

/** Revoke a connection that showed signs of theft, and tell its owner (once: only if it was still live). */
async function disconnectForSafety(grantId: string, reason: "code_reuse" | "refresh_reuse", meta: RequestMeta, now: Date): Promise<void> {
  const rows = await db.transaction((tx) => revokeGrants(tx, { grantIds: [grantId] }, { actor: null, reason, now }));
  for (const r of rows) {
    await noticeToOwner(r.employeeId, {
      type: "device.disconnected_for_safety",
      grantId: r.id,
      title: "A browser was disconnected from your account for safety",
      body:
        reason === "refresh_reuse"
          ? `The Chrome extension on ${r.deviceLabel} was disconnected because an old sign-in key was used again, which can mean someone copied it. Connect your browser again, and tell your admin if this keeps happening.`
          : `The Chrome extension on ${r.deviceLabel} was disconnected because a connect code was used twice. Connect your browser again, and tell your admin if this wasn’t you.`,
    });
  }
  if (rows.length) logger.warn({ grantId, reason, ip: meta.ip }, "extension connection revoked for safety");
}

/**
 * grant_type=refresh_token: rotate. The presented refresh token is marked used and a new pair is
 * issued. A used token presented again, however soon, is treated as theft (RFC 9700 §4.14.2):
 * the whole connection is revoked and its owner told. There is deliberately no grace window: the
 * extension refreshes single-flight (a Web Lock, in its background worker only), so a second use
 * is never the browser racing itself, and a window would let a thief who refreshes first keep a
 * rotating chain while the real browser is signed out. The cost: a browser whose refresh
 * response is lost in transit is disconnected and must connect again.
 */
export async function refreshConnection(refreshToken: string, meta: RequestMeta, now: Date = new Date()): Promise<TokenResponse> {
  if (tokenKind(refreshToken) !== "refresh") throw invalidRefresh();
  const hash = hashToken(refreshToken);
  type Outcome = { ok: TokenResponse } | { reuse: string } | { fail: ExtError };
  const outcome: Outcome = await db.transaction(async (tx): Promise<Outcome> => {
    const [row] = await tx
      .select({ token: extensionTokens, grant: extensionGrants })
      .from(extensionTokens)
      .innerJoin(extensionGrants, eq(extensionGrants.id, extensionTokens.grantId))
      .where(eq(extensionTokens.tokenHash, hash))
      .for("update")
      .limit(1);
    if (!row || row.token.kind !== "refresh") return { fail: invalidRefresh() };
    const { token, grant } = row;
    if (grant.revokedAt || grant.expiresAt <= now) return { fail: invalidRefresh() };
    if (token.usedAt) return { reuse: grant.id };
    try {
      assertOriginMatches(meta.origin, grant.extensionId, grant.id);
    } catch (e) {
      return { fail: e as ExtError };
    }
    if (token.expiresAt <= now) return { fail: invalidRefresh() };
    const limited = hit("refreshGrant", grant.id);
    if (limited) return { fail: extErrors.rateLimited(limited) };
    if (!(await activeEmployee(tx, grant.employeeId, grant.userId))) return { fail: extErrors.accountInactive() };
    await tx.update(extensionTokens).set({ usedAt: now }).where(eq(extensionTokens.id, token.id));
    const pair = await mintPair(tx, grant, { familyId: token.familyId, parentId: token.id, now });
    await tx
      .update(extensionGrants)
      .set({ lastUsedAt: now, lastIp: meta.ip ?? grant.lastIp, lastUserAgent: meta.userAgent?.slice(0, 300) ?? grant.lastUserAgent })
      .where(eq(extensionGrants.id, grant.id));
    // Keep used refresh tokens until they expire (reuse detection); drop long-expired rows.
    await tx.delete(extensionTokens).where(and(eq(extensionTokens.grantId, grant.id), lt(extensionTokens.expiresAt, new Date(now.getTime() - PURGE_AFTER_MS))));
    return { ok: tokenResponse(grant, pair, now) };
  });
  if ("ok" in outcome) return outcome.ok;
  if ("fail" in outcome) throw outcome.fail;
  logger.warn({ grantId: outcome.reuse, ip: meta.ip }, "extension refresh token reused; revoking the connection");
  await disconnectForSafety(outcome.reuse, "refresh_reuse", meta, now);
  throw extErrors.grantRevoked("This browser was disconnected from the portal for safety, because an old sign-in was used again. Connect it again.");
}

/**
 * POST /api/ext/v1/token/revoke ("Disconnect" in the extension, RFC 7009): revokes the connection
 * behind either token. Unknown or already revoked tokens are not an error.
 */
export async function revokeByToken(token: string, meta: RequestMeta, now: Date = new Date()): Promise<void> {
  const kind = tokenKind(token);
  if (kind !== "access" && kind !== "refresh") return;
  const [row] = await db
    .select({ grantId: extensionTokens.grantId, extensionId: extensionGrants.extensionId, employeeId: extensionGrants.employeeId, userId: extensionGrants.userId, revokedAt: extensionGrants.revokedAt })
    .from(extensionTokens)
    .innerJoin(extensionGrants, eq(extensionGrants.id, extensionTokens.grantId))
    .where(and(eq(extensionTokens.tokenHash, hashToken(token)), eq(extensionTokens.kind, kind)))
    .limit(1);
  if (!row || row.revokedAt) return;
  assertOriginMatches(meta.origin, row.extensionId);
  const person = await loadActorForEmployee(row.employeeId, { userId: row.userId, sessionId: null, allowInactive: true });
  await db.transaction((tx) => revokeGrants(tx, { grantIds: [row.grantId] }, { actor: person, reason: "extension", now }));
}

// ------------------------------------------------------------------ authenticating API calls

export interface AuthenticatedConnection {
  grant: Pick<ExtensionGrant, "id" | "employeeId" | "userId" | "extensionId" | "deviceLabel" | "scopes" | "createdAt">;
  /** The person's own actor, freshly loaded. Only for counts that must match the portal; never for data. */
  person: Actor;
  /** The actor every handler runs as: the person's permissions clamped to the connection's scopes. */
  actor: Actor;
}

/**
 * Resolve `Authorization: Bearer kwx_at_…` (already parsed) into the connection and its actor.
 * Database lookup on every call: a revoked connection, an expired token or a deactivated
 * employee is refused on the very next request (AUTH-05, EXT-02).
 */
export async function authenticateAccessToken(token: string, meta: RequestMeta, now: Date = new Date()): Promise<AuthenticatedConnection> {
  if (tokenKind(token) !== "access") throw extErrors.invalidToken();
  const [row] = await db
    .select({ token: extensionTokens, grant: extensionGrants })
    .from(extensionTokens)
    .innerJoin(extensionGrants, eq(extensionGrants.id, extensionTokens.grantId))
    .where(eq(extensionTokens.tokenHash, hashToken(token)))
    .limit(1);
  if (!row || row.token.kind !== "access") throw extErrors.invalidToken();
  const { grant } = row;
  if (grant.revokedAt || grant.expiresAt <= now) throw extErrors.grantRevoked();
  if (row.token.expiresAt <= now) throw extErrors.tokenExpired();
  assertOriginMatches(meta.origin, grant.extensionId, grant.id);
  if (!(await activeEmployee(db, grant.employeeId, grant.userId))) throw extErrors.accountInactive();
  const person = await loadActorForEmployee(grant.employeeId, { userId: grant.userId, sessionId: null });
  if (!person) throw extErrors.accountInactive();
  if (!grant.lastUsedAt || now.getTime() - grant.lastUsedAt.getTime() > TOUCH_EVERY_MS || (meta.ip && meta.ip !== grant.lastIp)) {
    await db
      .update(extensionGrants)
      .set({ lastUsedAt: now, lastIp: meta.ip ?? grant.lastIp, lastUserAgent: meta.userAgent?.slice(0, 300) ?? grant.lastUserAgent })
      .where(eq(extensionGrants.id, grant.id));
  }
  return {
    grant: { id: grant.id, employeeId: grant.employeeId, userId: grant.userId, extensionId: grant.extensionId, deviceLabel: grant.deviceLabel, scopes: grant.scopes, createdAt: grant.createdAt },
    person,
    actor: clampToScopes(person, grant),
  };
}

/**
 * Re-resolve the actor behind a long-lived extension stream (AUTH-05, EXT-02): the connection is
 * still live, the employee still active, permissions reloaded and clamped again. Null closes the
 * stream. Called by `revalidateStreamActor` for actors with `via.kind === "extension"`.
 */
export async function revalidateConnectionActor(actor: Actor, now: Date = new Date()): Promise<Actor | null> {
  const grantId = actor.via?.kind === "extension" ? actor.via.grantId : null;
  if (!grantId) return null;
  const [g] = await db
    .select()
    .from(extensionGrants)
    .where(and(eq(extensionGrants.id, grantId), isNull(extensionGrants.revokedAt), gt(extensionGrants.expiresAt, now)))
    .limit(1);
  if (!g || g.employeeId !== actor.employeeId) return null;
  if (!(await activeEmployee(db, g.employeeId, g.userId))) return null;
  const person = await loadActorForEmployee(g.employeeId, { userId: g.userId, sessionId: null });
  return person ? clampToScopes(person, g) : null;
}

/** Is the connection still live (SSE re-checks)? */
export async function isGrantActive(grantId: string, now: Date = new Date()): Promise<boolean> {
  const [g] = await db
    .select({ id: extensionGrants.id, employeeId: extensionGrants.employeeId, userId: extensionGrants.userId })
    .from(extensionGrants)
    .where(and(eq(extensionGrants.id, grantId), isNull(extensionGrants.revokedAt), gt(extensionGrants.expiresAt, now)))
    .limit(1);
  return Boolean(g && (await activeEmployee(db, g.employeeId, g.userId)));
}

// ------------------------------------------------------------------ Settings → Connected devices

export interface DeviceView {
  id: string;
  deviceLabel: string;
  kindLabel: string;
  scopes: ExtScope[];
  scopeLines: string[];
  connectedAt: Date;
  lastUsedAt: Date | null;
  /** Shown to the person and to admins only. */
  lastIp: string | null;
  /** "active": in use; "idle": not used for 30 days, it must connect again before it works. */
  state: "active" | "idle" | "revoked";
  revokedAt: Date | null;
  revokeReason: GrantRevokeReason | null;
  revokedByName: string | null;
  /** Admin lists only: whose browser it is (work name). */
  owner?: { employeeId: string; name: string };
  /** Whose browser it is, for the Super Admin line (only a Super Admin disconnects a Super Admin's browser). */
  ownerEmployeeId: string;
  ownerIsSuperAdmin: boolean;
}

export const REVOKE_REASON_LABELS: Record<GrantRevokeReason, string> = {
  user: "Disconnected by its owner",
  admin: "Disconnected by an admin",
  extension: "Disconnected from the extension",
  signed_out_everywhere: "Signed out everywhere (account change)",
  refresh_reuse: "Disconnected for safety (an old sign-in was reused)",
  code_reuse: "Disconnected for safety (a connect code was reused)",
};

const revoker = alias(employees, "revoker");
const owner = alias(employees, "owner");

function liveRefreshSql(now: Date) {
  return sql<boolean>`exists (select 1 from ${extensionTokens} t where t.grant_id = ${extensionGrants.id} and t.kind = 'refresh' and t.used_at is null and t.expires_at > ${now})`;
}

async function selectDevices(where: SQL, opts: { now: Date; withOwner: boolean; limit?: number }): Promise<DeviceView[]> {
  const rows = await db
    .select({
      g: extensionGrants,
      revokedByName: revoker.displayName,
      ownerName: owner.displayName,
      ownerRole: owner.role,
      live: liveRefreshSql(opts.now),
    })
    .from(extensionGrants)
    .innerJoin(owner, eq(owner.id, extensionGrants.employeeId))
    .leftJoin(revoker, eq(revoker.id, extensionGrants.revokedBy))
    .where(where)
    .orderBy(sql`${extensionGrants.revokedAt} is not null`, desc(sql`coalesce(${extensionGrants.lastUsedAt}, ${extensionGrants.createdAt})`), asc(extensionGrants.id))
    .limit(opts.limit ?? 200);
  return rows.map(({ g, revokedByName, ownerName, ownerRole, live }) => ({
    id: g.id,
    deviceLabel: g.deviceLabel,
    kindLabel: "The Chrome extension",
    scopes: parseScopes(g.scopes),
    scopeLines: describeScopes(g.scopes),
    connectedAt: g.createdAt,
    lastUsedAt: g.lastUsedAt,
    lastIp: g.lastIp,
    state: g.revokedAt ? "revoked" : live && g.expiresAt > opts.now ? "active" : "idle",
    revokedAt: g.revokedAt,
    revokeReason: g.revokeReason ?? null,
    revokedByName: revokedByName ?? null,
    ...(opts.withOwner ? { owner: { employeeId: g.employeeId, name: ownerName } } : {}),
    ownerEmployeeId: g.employeeId,
    ownerIsSuperAdmin: ownerRole === "super_admin",
  }));
}

/** Kept visible after revoking, so a person or admin can see what happened. */
const RECENT_REVOKED_MS = 30 * 24 * 60 * 60_000;

function visibleGrants(now: Date): SQL {
  return and(
    gt(extensionGrants.expiresAt, new Date(now.getTime() - RECENT_REVOKED_MS)),
    or(isNull(extensionGrants.revokedAt), gt(extensionGrants.revokedAt, new Date(now.getTime() - RECENT_REVOKED_MS))),
  )!;
}

/** The signed-in person's connected browsers (Settings → Connected devices). */
export async function listMyDevices(actor: Actor, now: Date = new Date()): Promise<DeviceView[]> {
  if (actor.kind !== "user") throw new ForbiddenError();
  return selectDevices(and(eq(extensionGrants.employeeId, actor.employeeId), visibleGrants(now))!, { now, withOwner: false });
}

/** An employee's connected browsers (People → record → Sign-in). people.manage, or the person. */
export async function listDevicesOf(actor: Actor, employeeId: string, now: Date = new Date()): Promise<DeviceView[]> {
  if (employeeId !== actor.employeeId && !can(actor, "people.manage")) throw new ForbiddenError("You cannot see this person’s connected devices.");
  return selectDevices(and(eq(extensionGrants.employeeId, employeeId), visibleGrants(now))!, { now, withOwner: false });
}

/** Every live connection in the company (Admin → Connected devices). people.manage only. */
export async function listAllDevices(actor: Actor, opts: { includeRevoked?: boolean } = {}, now: Date = new Date()): Promise<DeviceView[]> {
  if (!can(actor, "people.manage")) throw new ForbiddenError("Only the People team can see every connected device.");
  const where = opts.includeRevoked ? visibleGrants(now) : and(isNull(extensionGrants.revokedAt), gt(extensionGrants.expiresAt, now))!;
  return selectDevices(where, { now, withOwner: true, limit: 500 });
}

/** How many browsers are connected right now (for headers and empty states). */
export async function countMyActiveDevices(actor: Actor, now: Date = new Date()): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(extensionGrants)
    .where(and(eq(extensionGrants.employeeId, actor.employeeId), isNull(extensionGrants.revokedAt), gt(extensionGrants.expiresAt, now), liveRefreshSql(now)));
  return r?.n ?? 0;
}

/**
 * Disconnect one browser (EXT-02). Its owner may always; a People-team member (people.manage)
 * may for anyone, except that only a Super Admin disconnects a Super Admin's browser (the same
 * line as reactivating one). Takes effect on the browser's next request.
 */
export async function revokeDevice(actor: Actor, grantId: string, now: Date = new Date()): Promise<{ id: string; deviceLabel: string }> {
  assertWritable(actor);
  if (actor.kind !== "user" || actor.via) throw new ForbiddenError("Disconnect browsers from the portal.");
  const [g] = await db
    .select({ id: extensionGrants.id, employeeId: extensionGrants.employeeId, revokedAt: extensionGrants.revokedAt, ownerRole: employees.role })
    .from(extensionGrants)
    .innerJoin(employees, eq(employees.id, extensionGrants.employeeId))
    .where(eq(extensionGrants.id, grantId))
    .limit(1);
  const own = g?.employeeId === actor.employeeId;
  if (!g || (!own && !can(actor, "people.manage"))) throw new NotFoundError("That connected device doesn’t exist.");
  if (!own && g.ownerRole === "super_admin" && actor.role !== "super_admin") {
    await audit(actor, "device.revoke", { type: "extension_grant", id: g.id }, { reason: "admin", employeeId: g.employeeId }, { outcome: "denied" });
    throw new ForbiddenError("Only a Super Admin can disconnect a Super Admin’s browser.");
  }
  if (g.revokedAt) throw new DomainError("This browser is already disconnected.");
  const [row] = await db.transaction((tx) => revokeGrants(tx, { grantIds: [g.id] }, { actor, reason: own ? "user" : "admin", now }));
  if (!row) throw new DomainError("This browser is already disconnected.");
  return { id: row.id, deviceLabel: row.deviceLabel };
}

/** Disconnect every browser of one person (People → record → Sign-in, "Disconnect all"). */
export async function revokeAllDevicesOf(actor: Actor, employeeId: string, now: Date = new Date()): Promise<number> {
  assertWritable(actor);
  if (actor.kind !== "user" || actor.via) throw new ForbiddenError("Disconnect browsers from the portal.");
  const own = employeeId === actor.employeeId;
  if (!own && !can(actor, "people.manage")) throw new ForbiddenError("You cannot disconnect this person’s browsers.");
  if (!own) {
    const [e] = await db.select({ role: employees.role }).from(employees).where(eq(employees.id, employeeId)).limit(1);
    if (!e) throw new NotFoundError("Employee not found.");
    if (e.role === "super_admin" && actor.role !== "super_admin") throw new ForbiddenError("Only a Super Admin can disconnect a Super Admin’s browsers.");
  }
  const rows = await db.transaction((tx) => revokeGrants(tx, { employeeId }, { actor, reason: own ? "user" : "admin", now }));
  return rows.length;
}

/** Grants of `employeeId` that are live (tests and the admin view's counts). */
export async function activeGrantIds(employeeId: string, now: Date = new Date()): Promise<string[]> {
  const rows = await db
    .select({ id: extensionGrants.id })
    .from(extensionGrants)
    .where(and(eq(extensionGrants.employeeId, employeeId), isNull(extensionGrants.revokedAt), gt(extensionGrants.expiresAt, now)));
  return rows.map((r) => r.id);
}

