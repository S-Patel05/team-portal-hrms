import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { api, queryString, routePath } from "@/lib/api";
import { setRefresher } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import { accessTokenItem, authProblemItem, connectionItem, refreshTokenItem } from "@/lib/storage";
import { connected, extError, json, mockFetch, ORIGIN, tokenBody } from "./helpers";

const TASK_ID = "0b6f5e2a-8c1d-4e3f-9a7b-1c2d3e4f5a6b";

beforeEach(() => {
  fakeBrowser.reset();
  // No background worker in unit tests: refresh in place.
  setRefresher("direct");
});

describe("request building", () => {
  it("fills the :id segment and drops empty query values", () => {
    expect(routePath("/tasks/:id/complete", TASK_ID)).toBe(`/tasks/${TASK_ID}/complete`);
    expect(() => routePath("/tasks/:id/complete")).toThrow(ApiError);
    expect(queryString({ due: "today", cursor: undefined, limit: 20, empty: "" })).toBe("?due=today&limit=20");
    expect(queryString(undefined)).toBe("");
  });
});

describe("api()", () => {
  it("refuses to call before Connect", async () => {
    mockFetch(() => json(200, {}));
    await expect(api("summary")).rejects.toMatchObject({ code: "not_connected" });
  });

  it("sends the bearer token, never cookies, to the connected portal", async () => {
    await connected({ access: "kwx_at_live" });
    const { calls } = mockFetch(() => json(200, { unread: 4 }));
    const out = await api("notificationsUnread");
    expect(out).toEqual({ unread: 4 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${ORIGIN}/api/ext/v1/notifications/unread-count`);
    expect(calls[0]!.headers.authorization).toBe("Bearer kwx_at_live");
    expect(calls[0]!.init.credentials).toBe("omit");
    expect(calls[0]!.init.method).toBe("GET");
  });

  it("sends JSON bodies with the route's method and path", async () => {
    await connected();
    const { calls } = mockFetch(() => json(200, { ok: true, unread: 0 }));
    await api("notificationsMark", { body: { ids: [TASK_ID], read: true } });
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.headers["content-type"]).toBe("application/json");
    expect(calls[0]!.body).toEqual({ ids: [TASK_ID], read: true });
  });

  it("keeps only the contract's fields (the response allowlist)", async () => {
    await connected();
    mockFetch(() => json(200, { unread: 2, legalName: "should not survive" }));
    expect(await api("notificationsUnread")).toEqual({ unread: 2 });
  });

  it("refreshes once on an expired token, then retries with the new one", async () => {
    await connected({ access: "kwx_at_old", refresh: "kwx_rt_old" });
    const { calls } = mockFetch(({ url, headers, body }) => {
      if (url.endsWith("/token")) {
        expect(body).toEqual({ grant_type: "refresh_token", refresh_token: "kwx_rt_old" });
        return json(200, tokenBody(2));
      }
      return headers.authorization === "Bearer kwx_at_2" ? json(200, { unread: 1 }) : extError(401, "token_expired");
    });
    expect(await api("notificationsUnread")).toEqual({ unread: 1 });
    expect(calls.map((c) => c.url.replace(ORIGIN, ""))).toEqual(["/api/ext/v1/notifications/unread-count", "/api/ext/v1/token", "/api/ext/v1/notifications/unread-count"]);
    expect((await accessTokenItem.getValue())?.token).toBe("kwx_at_2");
    expect((await refreshTokenItem.getValue())?.token).toBe("kwx_rt_2");
  });

  it("refreshes before the call when the access token is about to expire", async () => {
    await connected({ accessMs: 20_000 });
    const { calls } = mockFetch(({ url }) => (url.endsWith("/token") ? json(200, tokenBody(3)) : json(200, { unread: 0 })));
    await api("notificationsUnread");
    expect(calls[0]!.url).toContain("/token");
    expect(calls[1]!.headers.authorization).toBe("Bearer kwx_at_3");
  });

  it("does not retry forever: a second 401 after refresh is an error", async () => {
    await connected();
    const { calls } = mockFetch(({ url }) => (url.endsWith("/token") ? json(200, tokenBody(4)) : extError(401, "invalid_token")));
    await expect(api("notificationsUnread")).rejects.toMatchObject({ code: "invalid_token", status: 401 });
    expect(calls).toHaveLength(3);
  });

  it("a revoked browser is disconnected and never retried", async () => {
    await connected();
    const { calls } = mockFetch(() => extError(401, "grant_revoked", "This browser was disconnected."));
    const err = await api("summary").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).disconnects).toBe(true);
    expect(calls).toHaveLength(1);
    expect(await connectionItem.getValue()).toBeNull();
    expect(await accessTokenItem.getValue()).toBeNull();
    expect(await refreshTokenItem.getValue()).toBeNull();
    expect((await authProblemItem.getValue())?.code).toBe("grant_revoked");
  });

  it("passes field errors through for forms", async () => {
    await connected();
    mockFetch(() => extError(422, "validation", "Check the form.", { fieldErrors: { title: ["Give the item a title"] } }));
    const err = (await api("taskCreate", { body: { title: "" } }).catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe("validation");
    expect(err.fieldErrors?.title).toEqual(["Give the item a title"]);
  });

  it("reports offline when the network fails", async () => {
    await connected();
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(api("summary")).rejects.toMatchObject({ code: "offline" });
  });

  it("maps a non-JSON error body to a generic code", async () => {
    await connected();
    mockFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    await expect(api("summary")).rejects.toMatchObject({ code: "internal", status: 502 });
  });
});
