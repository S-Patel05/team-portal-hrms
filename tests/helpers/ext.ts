/**
 * Browser-extension API test helpers: allowed extension ids, a fetch-like caller for the
 * /api/ext/v1 router (no Next server needed), and the full Connect handshake (portal session →
 * one-time code → PKCE exchange). Import lazily, after `createTestDb()`.
 */
import { createHash, randomBytes } from "node:crypto";
import type { TokenResponse } from "@/contracts/ext";

export const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
/** A second allowed id (e.g. the store build next to a dev build). */
export const OTHER_EXT_ID = "ponmlkjihgfedcbaponmlkjihgfedcba";
export const ORIGIN = `chrome-extension://${EXT_ID}`;
export const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Call before `createTestDb()` (it resets the env cache). */
export function allowTestExtensions() {
  process.env.EXTENSION_IDS = `${EXT_ID}, ${OTHER_EXT_ID}`;
}

export interface CallResult<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  json: T;
}

export interface CallOptions {
  token?: string;
  body?: unknown;
  /** Origin header; null sends none (a tool, not a browser). Default: the allowed extension. */
  origin?: string | null;
  headers?: Record<string, string>;
  rawBody?: string;
}

/** One request through the real router, like the extension's fetch with `credentials: "omit"`. */
export async function call<T = Record<string, unknown>>(method: string, path: string, opts: CallOptions = {}): Promise<CallResult<T>> {
  const { handleExtRequest } = await import("@/modules/ext-api/router");
  const url = new URL(`http://localhost:3942/api/ext/v1${path}`);
  const segments = url.pathname.replace(/^\/api\/ext\/v1\/?/, "").split("/").filter(Boolean);
  const headers = new Headers({ "user-agent": UA, ...opts.headers });
  if (opts.origin !== null) headers.set("origin", opts.origin ?? ORIGIN);
  if (opts.token) headers.set("authorization", `Bearer ${opts.token}`);
  let body: string | undefined;
  if (opts.rawBody !== undefined) body = opts.rawBody;
  else if (opts.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(opts.body);
  }
  const res = await handleExtRequest(new Request(url, { method, headers, body }), segments);
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: (text ? JSON.parse(text) : null) as T };
}

/**
 * The person's portal actor as `getActor()` builds it for a signed-in session, backed by a real
 * Better Auth session row signed in `signedInAgoMs` ago (Connect needs a recent sign-in).
 */
export async function sessionActor(employeeId: string, opts: { signedInAgoMs?: number } = {}) {
  const { db } = await import("@/platform/db/client");
  const { employees } = await import("@/modules/org/schema");
  const { sessions } = await import("@/modules/identity/schema");
  const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
  const { newId } = await import("@/platform/ids");
  const { eq } = await import("drizzle-orm");
  const [e] = await db.select({ userId: employees.userId }).from(employees).where(eq(employees.id, employeeId));
  const signedInAt = new Date(Date.now() - (opts.signedInAgoMs ?? 0));
  const sessionId = newId();
  await db.insert(sessions).values({
    id: sessionId,
    userId: e!.userId!,
    token: randomBytes(24).toString("base64url"),
    expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
    createdAt: signedInAt,
    updatedAt: signedInAt,
  });
  const actor = await loadActorForEmployee(employeeId, { userId: e!.userId, sessionId });
  if (!actor) throw new Error("inactive employee");
  return actor;
}

export function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  return { verifier, challenge };
}

/** A Connect code minted from the person's portal session (the Connect page's action). */
export async function connectCode(employeeId: string, opts: { scope?: string; extensionId?: string; device?: string } = {}) {
  const { createConnectCode } = await import("@/modules/devices/service");
  const { resetExtRateLimits } = await import("@/modules/devices/rate-limit");
  resetExtRateLimits();
  const pair = pkcePair();
  const c = await createConnectCode(
    await sessionActor(employeeId),
    { extensionId: opts.extensionId ?? EXT_ID, challenge: pair.challenge, device: opts.device ?? "Chrome on Windows", scope: opts.scope ?? null },
    { userAgent: UA },
  );
  return { ...c, ...pair };
}

/** Connect the Chrome extension for `employeeId` and return its tokens. */
export async function connect(employeeId: string, opts: { scope?: string; extensionId?: string; device?: string } = {}): Promise<TokenResponse> {
  const c = await connectCode(employeeId, opts);
  const r = await call<TokenResponse>("POST", "/token", {
    body: { grant_type: "authorization_code", code: c.code, code_verifier: c.verifier },
    origin: `chrome-extension://${opts.extensionId ?? EXT_ID}`,
  });
  if (r.status !== 200) throw new Error(`connect failed: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}

/** Audit rows written for an entity or by an actor, newest last. */
export async function auditRows(filter: { action?: string; actorEmployeeId?: string; entityId?: string }) {
  const { db } = await import("@/platform/db/client");
  const { auditLog } = await import("@/platform/audit/schema");
  const { and, asc, eq } = await import("drizzle-orm");
  return db
    .select()
    .from(auditLog)
    .where(
      and(
        filter.action ? eq(auditLog.action, filter.action) : undefined,
        filter.actorEmployeeId ? eq(auditLog.actorEmployeeId, filter.actorEmployeeId) : undefined,
        filter.entityId ? eq(auditLog.entityId, filter.entityId) : undefined,
      ),
    )
    .orderBy(asc(auditLog.occurredAt));
}
