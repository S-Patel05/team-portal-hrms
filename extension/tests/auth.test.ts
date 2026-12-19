import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  CONNECT_NOTICES,
  CONNECT_TTL_MS,
  connectPageUrl,
  disconnect,
  expireStaleConnect,
  getAccessToken,
  handleExternalMessage,
  handleTabRemoved,
  prepareConnect,
  refreshAccessToken,
  setRefresher,
} from "@/lib/auth";
import { challengeFor } from "@/lib/pkce";
import { accessTokenItem, authProblemItem, connectionItem, connectNoticeItem, notifyStateItem, pendingConnectItem, refreshTokenItem } from "@/lib/storage";
import { connected, EXT_ID, extError, GRANT_ID, json, mockFetch, ORIGIN, tokenBody } from "./helpers";

beforeEach(() => {
  fakeBrowser.reset();
  setRefresher("direct");
});

describe("token storage", () => {
  it("keeps the access token in session storage and the refresh token in local storage", async () => {
    await connected();
    const session = await fakeBrowser.storage.session.get(null);
    const local = await fakeBrowser.storage.local.get(null);
    expect(Object.keys(session)).toContain("kw.accessToken");
    expect(Object.keys(session)).not.toContain("kw.refreshToken");
    expect(Object.keys(local)).toContain("kw.refreshToken");
    expect(Object.keys(local)).not.toContain("kw.accessToken");
  });
});

describe("refresh", () => {
  it("is single-flight: concurrent callers share one request (a reused refresh token would disconnect)", async () => {
    await connected({ accessMs: 0 });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { calls } = mockFetch(async () => {
      await gate;
      return json(200, tokenBody(7));
    });
    const all = Promise.all([refreshAccessToken("kwx_at_old"), refreshAccessToken("kwx_at_old"), getAccessToken(), getAccessToken()]);
    release();
    expect(await all).toEqual(["kwx_at_7", "kwx_at_7", "kwx_at_7", "kwx_at_7"]);
    expect(calls).toHaveLength(1);
  });

  it("returns the token another page already refreshed instead of spending the refresh token again", async () => {
    await connected({ access: "kwx_at_new", accessMs: 10 * 60_000 });
    const { calls } = mockFetch(() => json(200, tokenBody(9)));
    expect(await refreshAccessToken("kwx_at_stale")).toBe("kwx_at_new");
    expect(calls).toHaveLength(0);
  });

  it("rotates: the new refresh token replaces the old one", async () => {
    await connected({ accessMs: 0, refresh: "kwx_rt_1" });
    mockFetch(() => json(200, tokenBody(2)));
    await getAccessToken();
    expect((await refreshTokenItem.getValue())?.token).toBe("kwx_rt_2");
    const access = await accessTokenItem.getValue();
    expect(access?.token).toBe("kwx_at_2");
    expect(access!.expiresAt).toBeGreaterThan(Date.now() + 14 * 60_000);
  });

  it("an invalid refresh token revokes the connection on the server, then disconnects with a reason", async () => {
    await connected({ accessMs: 0 });
    const { calls } = mockFetch((c) => (c.url.endsWith("/token/revoke") ? json(200, { ok: true }) : extError(400, "invalid_grant", "Connect again.")));
    await expect(getAccessToken()).rejects.toMatchObject({ code: "invalid_grant" });
    const revoke = calls.find((c) => c.url.endsWith("/token/revoke"));
    expect(revoke?.body, "the server is told before the browser forgets the token").toEqual({ token: "kwx_rt_old" });
    expect(await connectionItem.getValue()).toBeNull();
    expect(await refreshTokenItem.getValue()).toBeNull();
    expect((await authProblemItem.getValue())?.code).toBe("invalid_grant");
  });

  it("keeps the tokens when the portal is unreachable (try again later)", async () => {
    await connected({ accessMs: 0 });
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(getAccessToken()).rejects.toMatchObject({ code: "offline" });
    expect(await refreshTokenItem.getValue()).not.toBeNull();
    expect(await connectionItem.getValue()).not.toBeNull();
  });

  it("an expired refresh token disconnects without a request", async () => {
    await connected({ accessMs: 0 });
    await refreshTokenItem.setValue({ token: "kwx_rt_old", expiresAt: Date.now() - 1 });
    const { calls } = mockFetch(() => json(200, tokenBody(1)));
    await expect(getAccessToken()).rejects.toMatchObject({ code: "invalid_grant" });
    expect(calls).toHaveLength(0);
  });

  it("pages ask the background worker to refresh (it outlives a popup closing mid-request)", async () => {
    await connected({ access: "kwx_at_old", accessMs: 0 });
    const seen: unknown[] = [];
    fakeBrowser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      seen.push(message);
      sendResponse({ ok: true, token: "kwx_at_from_worker" });
      return true;
    });
    setRefresher("background");
    expect(await getAccessToken()).toBe("kwx_at_from_worker");
    expect(seen).toEqual([{ type: "kw.refresh", stale: "kwx_at_old" }]);
  });

  it("a page sees the worker's error code (for example a disconnected browser)", async () => {
    await connected({ accessMs: 0 });
    fakeBrowser.runtime.onMessage.addListener((_m, _s, sendResponse) => {
      sendResponse({ ok: false, code: "grant_revoked", message: "This browser was disconnected." });
      return true;
    });
    setRefresher("background");
    await expect(getAccessToken()).rejects.toMatchObject({ code: "grant_revoked" });
  });
});

describe("Connect", () => {
  it("opens the portal page with a S256 challenge for a fresh verifier and a random state", async () => {
    const { url, pending } = await prepareConnect(ORIGIN, EXT_ID);
    const u = new URL(url);
    expect(`${u.origin}${u.pathname}`).toBe(`${ORIGIN}/connect/extension`);
    expect(u.searchParams.get("extension_id")).toBe(EXT_ID);
    expect(u.searchParams.get("challenge_method")).toBe("S256");
    expect(u.searchParams.get("challenge")).toBe(await challengeFor(pending.verifier));
    expect(u.searchParams.get("state")).toBe(pending.state);
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The verifier never leaves the extension: it is not in the URL.
    expect(url).not.toContain(pending.verifier);
    expect(await pendingConnectItem.getValue()).toEqual(pending);
    expect(Object.keys(await fakeBrowser.storage.session.get(null))).toContain("kw.pendingConnect");
  });

  it("refuses a portal this build does not allow", async () => {
    await expect(prepareConnect("https://evil.example.com", EXT_ID)).rejects.toMatchObject({ code: "origin_not_allowed" });
  });

  it("builds the Connect page address", () => {
    expect(connectPageUrl(ORIGIN, { extensionId: EXT_ID, challenge: "c".repeat(43), state: "s".repeat(32) })).toBe(
      `${ORIGIN}/connect/extension?extension_id=${EXT_ID}&challenge=${"c".repeat(43)}&challenge_method=S256&state=${"s".repeat(32)}`,
    );
  });

  async function pending() {
    return (await prepareConnect(ORIGIN, EXT_ID)).pending;
  }

  it("swaps the code and the verifier for tokens when the portal page that was opened sends it", async () => {
    const p = await pending();
    const { calls } = mockFetch(() => json(200, tokenBody(1)));
    let notified = false;
    const reply = await handleExternalMessage({ type: "kw.connect", code: "kwx_ac_abc", state: p.state }, { origin: ORIGIN }, () => {
      notified = true;
    });
    expect(reply).toEqual({ ok: true });
    expect(calls[0]!.url).toBe(`${ORIGIN}/api/ext/v1/token`);
    expect(calls[0]!.body).toEqual({ grant_type: "authorization_code", code: "kwx_ac_abc", code_verifier: p.verifier });
    expect(calls[0]!.init.credentials).toBe("omit");
    expect(await connectionItem.getValue()).toMatchObject({ origin: ORIGIN, grantId: GRANT_ID });
    expect((await accessTokenItem.getValue())?.token).toBe("kwx_at_1");
    expect((await refreshTokenItem.getValue())?.token).toBe("kwx_rt_1");
    expect(await pendingConnectItem.getValue()).toBeNull();
    expect(await notifyStateItem.getValue()).toEqual({ since: null, seen: [] });
    expect(notified).toBe(true);
  });

  it("ignores a page on another origin", async () => {
    const p = await pending();
    const { calls } = mockFetch(() => json(200, tokenBody(1)));
    const reply = await handleExternalMessage({ type: "kw.connect", code: "kwx_ac_abc", state: p.state }, { origin: "https://portal.example.com" });
    expect(reply.ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await connectionItem.getValue()).toBeNull();
  });

  it("ignores a stale or forged state", async () => {
    await pending();
    const { calls } = mockFetch(() => json(200, tokenBody(1)));
    const reply = await handleExternalMessage({ type: "kw.connect", code: "kwx_ac_abc", state: "not-the-state" }, { url: `${ORIGIN}/connect/extension?x=1` });
    expect(reply.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("ignores a code when no Connect was started", async () => {
    const { calls } = mockFetch(() => json(200, tokenBody(1)));
    const reply = await handleExternalMessage({ type: "kw.connect", code: "kwx_ac_abc", state: "abcdefgh" }, { origin: ORIGIN });
    expect(reply.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("refuses an old Connect", async () => {
    const p = await pending();
    await pendingConnectItem.setValue({ ...p, startedAt: Date.now() - CONNECT_TTL_MS - 1 });
    const { calls } = mockFetch(() => json(200, tokenBody(1)));
    expect((await handleExternalMessage({ type: "kw.connect", code: "kwx_ac_abc", state: p.state }, { origin: ORIGIN })).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("Cancel on the portal page clears the pending Connect", async () => {
    const p = await pending();
    expect(await handleExternalMessage({ type: "kw.connect.cancelled", state: p.state }, { origin: ORIGIN })).toEqual({ ok: true });
    expect(await pendingConnectItem.getValue()).toBeNull();
    expect(await connectNoticeItem.getValue()).toBeNull();
  });

  it("a portal problem screen ends the pending Connect and leaves its reason for the panel", async () => {
    const p = await pending();
    const reason = "The portal is viewing as someone else. Stop viewing as them, then press Connect again.";
    expect(await handleExternalMessage({ type: "kw.connect.cancelled", state: p.state, reason }, { origin: ORIGIN })).toEqual({ ok: true });
    expect(await pendingConnectItem.getValue()).toBeNull();
    expect((await connectNoticeItem.getValue())?.message).toBe(reason);
  });

  it("closing the Connect tab ends the pending Connect (other tabs do not)", async () => {
    const p = await pending();
    await pendingConnectItem.setValue({ ...p, tabId: 42 });
    await handleTabRemoved(7);
    expect(await pendingConnectItem.getValue()).not.toBeNull();
    await handleTabRemoved(42);
    expect(await pendingConnectItem.getValue()).toBeNull();
    expect((await connectNoticeItem.getValue())?.message).toBe(CONNECT_NOTICES.tabClosed);
  });

  it("a Connect older than its lifetime stops waiting", async () => {
    const p = await pending();
    expect(await expireStaleConnect()).toBe(false);
    await pendingConnectItem.setValue({ ...p, startedAt: Date.now() - CONNECT_TTL_MS - 1 });
    expect(await expireStaleConnect()).toBe(true);
    expect(await pendingConnectItem.getValue()).toBeNull();
    expect((await connectNoticeItem.getValue())?.message).toBe(CONNECT_NOTICES.expired);
  });

  it("reports the server's reason when the code is refused", async () => {
    const p = await pending();
    mockFetch(() => extError(400, "invalid_grant", "This code was already used. Connect again."));
    const reply = await handleExternalMessage({ type: "kw.connect", code: "kwx_ac_abc", state: p.state }, { origin: ORIGIN });
    expect(reply).toEqual({ ok: false, error: "This code was already used. Connect again." });
    expect(await connectionItem.getValue()).toBeNull();
  });

  it("rejects messages that are not Connect messages", async () => {
    await pending();
    expect((await handleExternalMessage({ type: "something" }, { origin: ORIGIN })).ok).toBe(false);
    expect((await handleExternalMessage("hello", { origin: ORIGIN })).ok).toBe(false);
  });
});

describe("disconnect (sign out)", () => {
  it("revokes the refresh token at the portal and forgets everything", async () => {
    await connected({ refresh: "kwx_rt_bye" });
    const { calls } = mockFetch(() => json(200, { ok: true }));
    await disconnect();
    expect(calls[0]!.url).toBe(`${ORIGIN}/api/ext/v1/token/revoke`);
    expect(calls[0]!.body).toEqual({ token: "kwx_rt_bye" });
    expect(await connectionItem.getValue()).toBeNull();
    expect(await accessTokenItem.getValue()).toBeNull();
    expect(await refreshTokenItem.getValue()).toBeNull();
    expect(await authProblemItem.getValue()).toBeNull();
  });

  it("still forgets everything when the portal cannot be reached", async () => {
    await connected();
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await disconnect();
    expect(await connectionItem.getValue()).toBeNull();
  });
});
