/**
 * Chrome extension: connection, tokens and revocation against real Postgres (EXT-01, EXT-02).
 *
 * Connect (portal session only) → one-time code bound to the extension id and PKCE challenge →
 * code + verifier swapped for a 15-minute access token and a rotating refresh token. Covers PKCE
 * and origin checks, code replay (disconnects what it connected), refresh rotation and reuse
 * detection, the extension's own Disconnect, Settings and admin revocation (with the Super Admin
 * line), deactivation, scopes, CORS, cookies never authenticating, the portal never accepting
 * extension tokens, rate limits and unknown routes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { TokenResponse } from "@/contracts/ext";
import type { Actor } from "@/platform/authz/actor";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import { EXT_ID, ORIGIN, OTHER_EXT_ID, allowTestExtensions, auditRows, call, connect, connectCode, sessionActor } from "../helpers/ext";

let t: TestDb;
let svc: typeof import("@/modules/devices/service");
let ids: { emp: string; emp2: string; admin: string; superAdmin: string; superAdmin2: string };
let admin: Actor;
let superAdmin: Actor;

async function grantRow(grantId: string) {
  const { db } = await import("@/platform/db/client");
  const { extensionGrants } = await import("@/modules/devices/schema");
  const [g] = await db.select().from(extensionGrants).where(eq(extensionGrants.id, grantId));
  return g!;
}

async function failureOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

beforeAll(async () => {
  allowTestExtensions();
  t = await createTestDb();
  svc = await import("@/modules/devices/service");
  const emp = await makeEmployee({ role: "employee", name: "Ivy A" });
  const emp2 = await makeEmployee({ role: "employee", name: "Sam T" });
  const a = await makeEmployee({ role: "admin", name: "Nora Castillo" });
  const sa = await makeEmployee({ role: "super_admin", name: "Ravi M" });
  const sa2 = await makeEmployee({ role: "super_admin", name: "Morgan Hale" });
  ids = { emp: emp.id, emp2: emp2.id, admin: a.id, superAdmin: sa.id, superAdmin2: sa2.id };
  admin = await sessionActor(a.id);
  superAdmin = await sessionActor(sa.id);
});

afterAll(async () => {
  await t?.drop();
});

beforeEach(async () => {
  const { resetExtRateLimits } = await import("@/modules/devices/rate-limit");
  resetExtRateLimits();
});

describe("Connect page: only a person's own portal session mints a code", () => {
  it("refuses jobs, view-as, connected browsers, unknown extensions and malformed challenges", async () => {
    const { pkcePair } = await import("../helpers/ext");
    const { challenge } = pkcePair();
    const input = { extensionId: EXT_ID, challenge };
    const noSession = await actorFor(ids.emp);
    expect(await failureOf(svc.createConnectCode(noSession, input, { userAgent: null }))).toMatch(/FORBIDDEN/);
    const me = await sessionActor(ids.emp);
    expect(await failureOf(svc.createConnectCode({ ...me, readOnly: true }, input, { userAgent: null }))).toMatch(/READ_ONLY/);
    expect(await failureOf(svc.createConnectCode({ ...me, impersonator: { employeeId: ids.admin, name: "Nora Castillo" } }, input, { userAgent: null }))).toMatch(/FORBIDDEN/);
    expect(await failureOf(svc.createConnectCode({ ...me, via: { kind: "extension", grantId: "x", scopes: [] } }, input, { userAgent: null }))).toMatch(/FORBIDDEN/);
    expect(await failureOf(svc.createConnectCode(me, { ...input, extensionId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }, { userAgent: null }))).toMatch(/can’t connect/);
    expect(await failureOf(svc.createConnectCode(me, { ...input, challenge: "short" }, { userAgent: null }))).toMatch(/isn’t complete/);
  });

  it("needs a recent sign-in: an old (possibly stolen) session cookie cannot mint a code", async () => {
    const { pkcePair } = await import("../helpers/ext");
    const input = { extensionId: EXT_ID, challenge: pkcePair().challenge };
    const stale = await sessionActor(ids.emp, { signedInAgoMs: 11 * 60_000 });
    expect(await svc.connectNeedsFreshSignIn(stale)).toBe(true);
    expect(await failureOf(svc.createConnectCode(stale, input, { userAgent: null }))).toMatch(/FORBIDDEN.*Sign in again/);
    const denied = (await auditRows({ action: "device.connect.approve", actorEmployeeId: ids.emp })).filter((r) => r.outcome === "denied");
    expect(denied.at(-1)?.meta).toMatchObject({ reason: "stale_sign_in" });
    // A session with no row behind it (unknown sign-in time) counts as stale.
    const ghost = await actorFor(ids.emp);
    expect(await svc.connectNeedsFreshSignIn({ ...ghost, sessionId: "00000000-0000-4000-8000-000000000000" })).toBe(true);
    const fresh = await sessionActor(ids.emp, { signedInAgoMs: 60_000 });
    expect(await svc.connectNeedsFreshSignIn(fresh)).toBe(false);
    expect((await svc.createConnectCode(fresh, input, { userAgent: null })).code).toMatch(/^kwx_ac_/);
  });

  it("rate-limits Connect per person", async () => {
    const { pkcePair } = await import("../helpers/ext");
    const me = await sessionActor(ids.emp2);
    const { EXT_LIMITS } = await import("@/modules/devices/rate-limit");
    for (let i = 0; i < EXT_LIMITS.connectEmployee.max; i += 1) await svc.createConnectCode(me, { extensionId: EXT_ID, challenge: pkcePair().challenge }, { userAgent: null });
    expect(await failureOf(svc.createConnectCode(me, { extensionId: EXT_ID, challenge: pkcePair().challenge }, { userAgent: null }))).toMatch(/RATE_LIMITED/);
  });
});

describe("code exchange (authorization code + PKCE)", () => {
  it("issues a 15-minute access token and a 30-day refresh token, hashed at rest, and audits the connection", async () => {
    const c = await connectCode(ids.emp, { device: "Work laptop" });
    expect(await svc.connectCodeStatus(await sessionActor(ids.emp), c.code)).toBe("waiting");
    const r = await call<TokenResponse>("POST", "/token", { body: { grant_type: "authorization_code", code: c.code, code_verifier: c.verifier } });
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const tok = r.json;
    expect(tok.token_type).toBe("Bearer");
    expect(tok.access_token).toMatch(/^kwx_at_[A-Za-z0-9_-]{43}$/);
    expect(tok.refresh_token).toMatch(/^kwx_rt_[A-Za-z0-9_-]{43}$/);
    expect(tok.expires_in).toBeGreaterThan(14 * 60);
    expect(tok.expires_in).toBeLessThanOrEqual(15 * 60);
    expect(tok.refresh_expires_in).toBeGreaterThan(29 * 24 * 3600);
    expect(tok.scope.split(" ")).toContain("attendance");
    expect(await svc.connectCodeStatus(await sessionActor(ids.emp), c.code)).toBe("connected");
    // Someone else's code reads as expired.
    expect(await svc.connectCodeStatus(await sessionActor(ids.emp2), c.code)).toBe("expired");

    const g = await grantRow(tok.grant_id);
    expect(g).toMatchObject({ employeeId: ids.emp, extensionId: EXT_ID, deviceLabel: "Work laptop", revokedAt: null });
    const { db } = await import("@/platform/db/client");
    const { extensionTokens } = await import("@/modules/devices/schema");
    const rows = await db.select().from(extensionTokens).where(eq(extensionTokens.grantId, tok.grant_id));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(tok.access_token.slice(7));
      expect(JSON.stringify(row)).not.toContain(tok.refresh_token.slice(7));
    }
    expect((await auditRows({ action: "device.connect.approve", actorEmployeeId: ids.emp })).length).toBeGreaterThan(0);
    const [connected] = await auditRows({ action: "device.connect", entityId: tok.grant_id });
    expect(connected.meta).toMatchObject({ via: "extension", grantId: tok.grant_id, extensionId: EXT_ID });

    const me = await call<{ name: string }>("GET", "/me", { token: tok.access_token });
    expect(me.status).toBe(200);
    expect(me.json.name).toBe("Ivy A");
  });

  it("refuses a wrong verifier and burns the code", async () => {
    const c = await connectCode(ids.emp);
    const { pkcePair } = await import("../helpers/ext");
    const bad = await call("POST", "/token", { body: { grant_type: "authorization_code", code: c.code, code_verifier: pkcePair().verifier } });
    expect(bad.status).toBe(400);
    expect(bad.json).toMatchObject({ error: { code: "invalid_grant" } });
    const again = await call("POST", "/token", { body: { grant_type: "authorization_code", code: c.code, code_verifier: c.verifier } });
    expect(again.status).toBe(400);
    expect(await svc.connectCodeStatus(await sessionActor(ids.emp), c.code)).toBe("failed");
    // Both refusals are on the audit log (denied, sensitive): a sign of an intercepted code.
    const refused = (await auditRows({ action: "device.connect", entityId: ids.emp })).filter((r) => r.outcome === "denied");
    const reasons = refused.map((r) => (r.meta as { reason?: string }).reason);
    expect(reasons).toEqual(expect.arrayContaining(["pkce_mismatch", "code_replayed"]));
    expect(refused.every((r) => r.sensitivity === "sensitive")).toBe(true);
  });

  it("tells the person, in-app, that a browser was connected (with where and a way to disconnect)", async () => {
    const tok = await connect(ids.emp2, { device: "Kitchen PC" });
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const rows = await db.select().from(notifications).where(eq(notifications.recipientId, ids.emp2));
    const n = rows.find((r) => r.type === "device.connected" && r.entityId === tok.grant_id);
    expect(n).toBeTruthy();
    expect(n!.body).toContain("Kitchen PC");
    expect(n!.href).toBe("/settings/devices");
  });

  it("a replayed code disconnects what it connected (RFC 6749 §4.1.2)", async () => {
    const c = await connectCode(ids.emp);
    const first = await call<TokenResponse>("POST", "/token", { body: { grant_type: "authorization_code", code: c.code, code_verifier: c.verifier } });
    expect(first.status).toBe(200);
    const replay = await call("POST", "/token", { body: { grant_type: "authorization_code", code: c.code, code_verifier: c.verifier } });
    expect(replay.status).toBe(400);
    expect((await grantRow(first.json.grant_id)).revokeReason).toBe("code_reuse");
    const me = await call("GET", "/me", { token: first.json.access_token });
    expect(me.status).toBe(401);
    expect(me.json).toMatchObject({ error: { code: "grant_revoked" } });
  });

  it("refuses an expired code", async () => {
    const c = await connectCode(ids.emp);
    const { db } = await import("@/platform/db/client");
    const { extensionConnectCodes } = await import("@/modules/devices/schema");
    const { hashToken } = await import("@/modules/devices/tokens");
    await db.update(extensionConnectCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(extensionConnectCodes.codeHash, hashToken(c.code)));
    const r = await call("POST", "/token", { body: { grant_type: "authorization_code", code: c.code, code_verifier: c.verifier } });
    expect(r.status).toBe(400);
    expect(r.json).toMatchObject({ error: { code: "invalid_grant" } });
  });

  it("hands a code only to the extension it was minted for", async () => {
    const c = await connectCode(ids.emp);
    const other = await call("POST", "/token", { origin: `chrome-extension://${OTHER_EXT_ID}`, body: { grant_type: "authorization_code", code: c.code, code_verifier: c.verifier } });
    expect(other.status).toBe(403);
    expect(other.json).toMatchObject({ error: { code: "origin_not_allowed" } });
    const c2 = await connectCode(ids.emp);
    const web = await call("POST", "/token", { origin: "https://evil.example", body: { grant_type: "authorization_code", code: c2.code, code_verifier: c2.verifier } });
    expect(web.status).toBe(403);
    expect(web.headers.get("access-control-allow-origin")).toBeNull();
    // A tool without an Origin header still needs the code and its verifier.
    const tool = await call("POST", "/token", { origin: null, body: { grant_type: "authorization_code", code: c2.code, code_verifier: c2.verifier } });
    expect(tool.status).toBe(200);
  });
});

describe("refresh tokens rotate; a reused one disconnects the browser (RFC 9700 §4.14)", () => {
  it("rotates and refuses the old refresh token", async () => {
    const tok = await connect(ids.emp);
    const r1 = await call<TokenResponse>("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: tok.refresh_token } });
    expect(r1.status).toBe(200);
    expect(r1.json.refresh_token).not.toBe(tok.refresh_token);
    expect(r1.json.access_token).not.toBe(tok.access_token);
    expect(r1.json.grant_id).toBe(tok.grant_id);
    expect((await call("GET", "/me", { token: r1.json.access_token })).status).toBe(200);

    // Theft. The whole connection is revoked, new tokens included.
    const { db } = await import("@/platform/db/client");
    const { extensionTokens } = await import("@/modules/devices/schema");
    const { hashToken } = await import("@/modules/devices/tokens");
    await db.update(extensionTokens).set({ usedAt: new Date(Date.now() - 60_000) }).where(eq(extensionTokens.tokenHash, hashToken(tok.refresh_token)));
    const reuse = await call("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: tok.refresh_token } });
    expect(reuse.status).toBe(401);
    expect(reuse.json).toMatchObject({ error: { code: "grant_revoked" } });
    const g = await grantRow(tok.grant_id);
    expect(g.revokeReason).toBe("refresh_reuse");
    expect((await call("GET", "/me", { token: r1.json.access_token })).status).toBe(401);
    expect((await call("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: r1.json.refresh_token } })).status).toBe(400);
    const [audited] = await auditRows({ action: "device.revoke", entityId: tok.grant_id });
    expect(audited.meta).toMatchObject({ reason: "refresh_reuse" });
    expect(audited.sensitivity).toBe("sensitive");
  });

  it("a thief who refreshes first loses the connection too: an immediate reuse revokes it (no grace window)", async () => {
    const tok = await connect(ids.emp, { device: "Work laptop" });
    // The thief redeems the stolen refresh token first and gets a working pair…
    const thief = await call<TokenResponse>("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: tok.refresh_token } });
    expect(thief.status).toBe(200);
    // …then the real browser refreshes with the same token a moment later.
    const real = await call("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: tok.refresh_token } });
    expect(real.status).toBe(401);
    expect(real.json).toMatchObject({ error: { code: "grant_revoked" } });
    expect((await grantRow(tok.grant_id)).revokeReason).toBe("refresh_reuse");
    // The thief's chain is dead as well.
    expect((await call("GET", "/me", { token: thief.json.access_token })).status).toBe(401);
    expect((await call("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: thief.json.refresh_token } })).status).toBe(400);
    // The owner is told, with a way to see their devices.
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const rows = await db.select().from(notifications).where(eq(notifications.recipientId, ids.emp));
    const notice = rows.find((n) => n.type === "device.disconnected_for_safety" && n.entityId === tok.grant_id);
    expect(notice).toBeTruthy();
    expect(notice!.href).toBe("/settings/devices");
  });

  it("a valid token presented from another extension is refused and logged, without revoking", async () => {
    const tok = await connect(ids.emp);
    const r = await call("GET", "/me", { token: tok.access_token, origin: `chrome-extension://${OTHER_EXT_ID}` });
    expect(r.status).toBe(403);
    expect((await grantRow(tok.grant_id)).revokedAt).toBeNull();
  });

  it("an expired access token says so; refreshing gets a new one", async () => {
    const tok = await connect(ids.emp);
    const { db } = await import("@/platform/db/client");
    const { extensionTokens } = await import("@/modules/devices/schema");
    const { hashToken } = await import("@/modules/devices/tokens");
    await db.update(extensionTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(extensionTokens.tokenHash, hashToken(tok.access_token)));
    const r = await call("GET", "/me", { token: tok.access_token });
    expect(r.status).toBe(401);
    expect(r.json).toMatchObject({ error: { code: "token_expired" } });
    expect(r.headers.get("www-authenticate")).toMatch(/Bearer/);
    const fresh = await call<TokenResponse>("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: tok.refresh_token } });
    expect((await call("GET", "/me", { token: fresh.json.access_token })).status).toBe(200);
  });

  it("refresh tokens are not access tokens and vice versa", async () => {
    const tok = await connect(ids.emp);
    expect((await call("GET", "/me", { token: tok.refresh_token })).status).toBe(401);
    const wrong = await call("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: `kwx_rt_${tok.access_token.slice(7)}` } });
    expect(wrong.status).toBe(400);
  });
});

describe("revocation (EXT-02)", () => {
  it("the extension's own Disconnect revokes the connection", async () => {
    const tok = await connect(ids.emp);
    const r = await call("POST", "/token/revoke", { body: { token: tok.refresh_token } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
    expect((await grantRow(tok.grant_id)).revokeReason).toBe("extension");
    expect((await call("GET", "/me", { token: tok.access_token })).json).toMatchObject({ error: { code: "grant_revoked" } });
    // Unknown and repeated revocations are not errors (RFC 7009).
    expect((await call("POST", "/token/revoke", { body: { token: tok.refresh_token } })).status).toBe(200);
    expect((await call("POST", "/token/revoke", { body: { token: "nonsense" } })).status).toBe(200);
  });

  it("Settings → Connected devices: the person disconnects one browser; nobody else can see or touch it", async () => {
    const tok = await connect(ids.emp, { device: "Home PC" });
    const me = await sessionActor(ids.emp);
    const mine = await svc.listMyDevices(me);
    const row = mine.find((d) => d.id === tok.grant_id)!;
    expect(row).toMatchObject({ deviceLabel: "Home PC", state: "active", kindLabel: "The Chrome extension" });
    expect(row.scopeLines.length).toBeGreaterThan(3);
    expect(row.lastUsedAt).not.toBeNull();

    const other = await sessionActor(ids.emp2);
    expect(await failureOf(svc.revokeDevice(other, tok.grant_id))).toMatch(/NOT_FOUND/);
    expect(await failureOf(svc.listDevicesOf(other, ids.emp))).toMatch(/FORBIDDEN/);
    expect(await failureOf(svc.listAllDevices(other))).toMatch(/FORBIDDEN/);

    await svc.revokeDevice(me, tok.grant_id);
    expect((await grantRow(tok.grant_id)).revokeReason).toBe("user");
    expect((await call("GET", "/me", { token: tok.access_token })).status).toBe(401);
    expect((await svc.listMyDevices(me)).find((d) => d.id === tok.grant_id)?.state).toBe("revoked");
    expect(await failureOf(svc.revokeDevice(me, tok.grant_id))).toMatch(/already disconnected/);
  });

  it("admins (people.manage) disconnect anyone's browser, except a Super Admin's, which takes a Super Admin", async () => {
    const empTok = await connect(ids.emp);
    expect((await svc.listDevicesOf(admin, ids.emp)).some((d) => d.id === empTok.grant_id)).toBe(true);
    expect((await svc.listAllDevices(admin)).find((d) => d.id === empTok.grant_id)?.owner?.name).toBe("Ivy A");
    await svc.revokeDevice(admin, empTok.grant_id);
    const g = await grantRow(empTok.grant_id);
    expect(g.revokeReason).toBe("admin");
    expect(g.revokedBy).toBe(ids.admin);

    const saTok = await connect(ids.superAdmin2);
    // The lists explain instead of offering a button the server would refuse.
    const { toDeviceItems } = await import("@/modules/devices/components/device-items");
    const forAdmin = toDeviceItems(await svc.listAllDevices(admin), admin).find((d) => d.id === saTok.grant_id)!;
    expect(forAdmin.canDisconnect).toBe(false);
    expect(toDeviceItems(await svc.listAllDevices(superAdmin), superAdmin).find((d) => d.id === saTok.grant_id)!.canDisconnect).toBe(true);
    expect(await failureOf(svc.revokeDevice(admin, saTok.grant_id))).toMatch(/Only a Super Admin/);
    expect((await auditRows({ action: "device.revoke", entityId: saTok.grant_id })).some((r) => r.outcome === "denied")).toBe(true);
    expect(await failureOf(svc.revokeAllDevicesOf(admin, ids.superAdmin2))).toMatch(/Only a Super Admin/);
    await svc.revokeDevice(superAdmin, saTok.grant_id);
    expect((await grantRow(saTok.grant_id)).revokeReason).toBe("admin");
  });

  it("disconnect all of one person's browsers", async () => {
    const a = await connect(ids.emp2, { device: "One" });
    const b = await connect(ids.emp2, { device: "Two" });
    expect(await svc.revokeAllDevicesOf(admin, ids.emp2)).toBeGreaterThanOrEqual(2);
    for (const tok of [a, b]) expect((await call("GET", "/me", { token: tok.access_token })).status).toBe(401);
  });

  it("deactivating a person revokes every connection in the same transaction (AUTH-05)", async () => {
    const victim = await makeEmployee({ role: "employee", name: "Leaving Person" });
    const a = await connect(victim.id, { device: "Office" });
    const b = await connect(victim.id, { device: "Laptop" });
    const identity = await import("@/modules/identity/service");
    await identity.deactivateEmployee(admin, victim.id, "Last day");
    for (const tok of [a, b]) {
      expect((await grantRow(tok.grant_id)).revokeReason).toBe("signed_out_everywhere");
      expect((await call("GET", "/me", { token: tok.access_token })).json).toMatchObject({ error: { code: "grant_revoked" } });
      expect((await call("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: tok.refresh_token } })).status).toBe(400);
    }
    expect(await svc.activeGrantIds(victim.id)).toEqual([]);
  });

  it("an inactive account is refused even before its connections are revoked", async () => {
    const p = await makeEmployee({ role: "employee", name: "Paused Person" });
    const tok = await connect(p.id);
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    await db.update(employees).set({ status: "inactive" }).where(eq(employees.id, p.id));
    const r = await call("GET", "/me", { token: tok.access_token });
    expect(r.status).toBe(401);
    expect(r.json).toMatchObject({ error: { code: "account_inactive" } });
    await db.update(employees).set({ status: "active" }).where(eq(employees.id, p.id));
  });
});

describe("scopes", () => {
  it("a connection reaches only its scopes; a refused write is audited as denied", async () => {
    const tok = await connect(ids.emp, { scope: "tasks" });
    expect(tok.scope).toBe("tasks");
    expect((await call("GET", "/tasks", { token: tok.access_token })).status).toBe(200);
    const read = await call("GET", "/attendance/today", { token: tok.access_token });
    expect(read.status).toBe(403);
    expect(read.json).toMatchObject({ error: { code: "insufficient_scope" } });
    const write = await call("POST", "/attendance/clock-in", { token: tok.access_token, body: {} });
    expect(write.status).toBe(403);
    const denied = (await auditRows({ action: "attendance.clock_in", actorEmployeeId: ids.emp })).filter((r) => r.outcome === "denied");
    expect(denied.at(-1)?.meta).toMatchObject({ via: "extension", grantId: tok.grant_id, reason: "scope" });
    const me = await call<{ can: Record<string, boolean>; scopes: string[] }>("GET", "/me", { token: tok.access_token });
    expect(me.json.scopes).toEqual(["tasks"]);
    expect(me.json.can).toMatchObject({ tasks: true, clock: false, leave: false, approve: false, notifications: false });
  });
});

describe("CORS, cookies and the portal boundary", () => {
  it("answers preflights only for the configured extensions", async () => {
    const ok = await call("OPTIONS", "/tasks", { headers: { "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(ok.headers.get("access-control-allow-headers")).toMatch(/Authorization/);
    expect(ok.headers.get("access-control-allow-methods")).toMatch(/POST/);
    expect(ok.headers.get("access-control-allow-credentials")).toBeNull();
    const evil = await call("OPTIONS", "/tasks", { origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
    const unlisted = await call("OPTIONS", "/tasks", { origin: "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    expect(unlisted.status).toBe(403);
  });

  it("refuses browsers on any other origin, the portal's own included, even with a valid token", async () => {
    const tok = await connect(ids.emp);
    for (const origin of ["http://localhost:3942", "https://evil.example", "null"]) {
      const r = await call("GET", "/me", { token: tok.access_token, origin });
      expect(r.status, origin).toBe(403);
      expect(r.headers.get("access-control-allow-origin")).toBeNull();
    }
    // A token minted for one extension is not usable from another allowed extension.
    const other = await call("GET", "/me", { token: tok.access_token, origin: `chrome-extension://${OTHER_EXT_ID}` });
    expect(other.status).toBe(403);
    expect(other.json).toMatchObject({ error: { code: "origin_not_allowed" } });
  });

  it("never authenticates with cookies", async () => {
    const r = await call("GET", "/me", { headers: { cookie: "kw.session_token=anything; kw.session_data=x" } });
    expect(r.status).toBe(401);
    expect(r.json).toMatchObject({ error: { code: "unauthenticated" } });
  });

  it("the portal never accepts extension tokens (no Better Auth bearer plugin)", async () => {
    const tok = await connect(ids.emp);
    const { auth } = await import("@/platform/auth/server");
    const plugins = (auth.options.plugins ?? []).map((p) => p.id);
    for (const id of ["bearer", "jwt", "one-time-token", "oauth-popup", "device-authorization"]) expect(plugins).not.toContain(id);
    const session = await auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${tok.access_token}` }) });
    expect(session).toBeNull();
  });

  it("rate-limits unknown tokens per client, refusing before the database once over", async () => {
    const { EXT_LIMITS } = await import("@/modules/devices/rate-limit");
    const before = process.env.TRUSTED_PROXY_HOPS;
    process.env.TRUSTED_PROXY_HOPS = "1";
    try {
      const from = { headers: { "x-forwarded-for": "203.0.113.7" } };
      let last = 0;
      for (let i = 0; i <= EXT_LIMITS.badTokenIp.max; i += 1) last = (await call("GET", "/me", { ...from, token: `kwx_at_${"x".repeat(43)}` })).status;
      expect(last).toBe(429);
      const r = await call("GET", "/me", { ...from, token: `kwx_at_${"y".repeat(43)}` });
      expect(r.status).toBe(429);
      expect(r.headers.get("retry-after")).toMatch(/^\d+$/);
      // Failed refreshes count too; another client is not affected.
      expect((await call("POST", "/token", { ...from, body: { grant_type: "refresh_token", refresh_token: `kwx_rt_${"z".repeat(43)}` } })).status).toBe(429);
      const tok = await connect(ids.emp);
      const other = { headers: { "x-forwarded-for": "198.51.100.9" } };
      expect((await call("GET", "/me", { ...other, token: tok.access_token })).status).toBe(200);
    } finally {
      if (before === undefined) delete process.env.TRUSTED_PROXY_HOPS;
      else process.env.TRUSTED_PROXY_HOPS = before;
    }
  });

  it("an unknown client IP never shares one bucket: junk from 'nowhere' cannot block everyone's refresh", async () => {
    const { EXT_LIMITS } = await import("@/modules/devices/rate-limit");
    // TRUSTED_PROXY_HOPS unset: every client IP is unknown (null).
    for (let i = 0; i <= EXT_LIMITS.tokenIp.max + 5; i += 1) {
      await call("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: `kwx_rt_${"q".repeat(43)}` } });
      await call("POST", "/token", { body: { grant_type: "authorization_code", code: `kwx_ac_${"q".repeat(43)}`, code_verifier: "v".repeat(43) } });
    }
    const tok = await connect(ids.emp);
    const r = await call<TokenResponse>("POST", "/token", { body: { grant_type: "refresh_token", refresh_token: tok.refresh_token } });
    expect(r.status).toBe(200);
  });

  it("refuses an oversized /token body without buffering it (byte cap, chunked or not)", async () => {
    const big = JSON.stringify({ grant_type: "refresh_token", refresh_token: "kwx_rt_" + "é".repeat(2000) });
    const r = await call("POST", "/token", { rawBody: big, headers: { "content-type": "application/json" } });
    expect(r.status).toBe(400);
    expect(r.json).toMatchObject({ error: { code: "invalid_request", message: "The request is too large." } });
    const { readBodyText } = await import("@/modules/ext-api/router");
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
        if (pulled > 1000) controller.close();
      },
    });
    const req = new Request("http://localhost/api/ext/v1/token", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    await expect(readBodyText(req, 2048)).rejects.toMatchObject({ code: "invalid_request" });
    expect(pulled).toBeLessThan(10);
  });
});

describe("routing and request hygiene", () => {
  it("unknown paths, wrong methods and bad ids", async () => {
    const tok = await connect(ids.emp);
    expect((await call("GET", "/nope", { token: tok.access_token })).status).toBe(404);
    const wrong = await call("DELETE", "/tasks", { token: tok.access_token });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("allow")).toMatch(/GET/);
    expect((await call("POST", "/tasks/not-a-uuid/complete", { token: tok.access_token })).status).toBe(404);
  });

  it("insists on JSON bodies and validates them", async () => {
    const tok = await connect(ids.emp);
    const text = await call("POST", "/tasks", { token: tok.access_token, rawBody: "title=x", headers: { "content-type": "text/plain" } });
    expect(text.status).toBe(400);
    expect(text.json).toMatchObject({ error: { code: "invalid_request" } });
    const broken = await call("POST", "/tasks", { token: tok.access_token, rawBody: "{", headers: { "content-type": "application/json" } });
    expect(broken.status).toBe(400);
    const invalid = await call<{ error: { code: string; fieldErrors: Record<string, string[]> } }>("POST", "/tasks", { token: tok.access_token, body: { title: "" } });
    expect(invalid.status).toBe(422);
    expect(invalid.json.error.fieldErrors.title?.[0]).toMatch(/title/);
  });
});
