/**
 * The side panel's realtime feed, GET /api/ext/v1/stream (EXT-07, EXT-02): bearer only, CORS for
 * the extension, channels limited to the connection's scopes, events relayed as ids and types,
 * and the stream ends with `session.revoked` soon after the browser is disconnected (the
 * connection is re-checked on a timer, shortened here; production uses 30 s).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { makeEmployee } from "../helpers/fixtures";
import { EXT_ID, ORIGIN, allowTestExtensions, connect } from "../helpers/ext";

let t: TestDb;
let empId: string;

async function openStream(token: string | null, method = "GET") {
  const { handleExtRequest } = await import("@/modules/ext-api/router");
  const headers = new Headers({ origin: ORIGIN });
  if (token) headers.set("authorization", `Bearer ${token}`);
  const controller = new AbortController();
  const res = await handleExtRequest(new Request("http://localhost:3942/api/ext/v1/stream", { method, headers, signal: controller.signal }), ["stream"]);
  return { res, abort: () => controller.abort() };
}

/** Read an SSE body until `until(text)` holds, it ends, or `ms` passes. */
async function readUntil(res: Response, ms: number, until: (text: string) => boolean): Promise<{ text: string; ended: boolean }> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let text = "";
  const deadline = Date.now() + ms;
  try {
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) return { text, ended: false };
      const next = await Promise.race([reader.read(), new Promise<"timeout">((r) => setTimeout(() => r("timeout"), left))]);
      if (next === "timeout") return { text, ended: false };
      if (next.done) return { text, ended: true };
      text += dec.decode(next.value);
      if (until(text)) return { text, ended: false };
    }
  } finally {
    reader.releaseLock();
  }
}

beforeAll(async () => {
  allowTestExtensions();
  t = await createTestDb();
  const { streamRevalidation } = await import("@/platform/authz/revalidate");
  streamRevalidation.everyMs = 200;
  empId = (await makeEmployee({ role: "employee", name: "Ivy A" })).id;
});

afterAll(async () => {
  await t?.drop();
});

describe("GET /stream", () => {
  it("needs a bearer token and GET", async () => {
    const noToken = await openStream(null);
    expect(noToken.res.status).toBe(401);
    const tok = await connect(empId);
    const post = await openStream(tok.access_token, "POST");
    expect(post.res.status).toBe(405);
  });

  it("listens only on the connection's scopes", async () => {
    const { streamChannels } = await import("@/modules/ext-api/stream");
    const actor = { employeeId: empId } as never;
    expect(streamChannels({ grant: { scopes: ["tasks"] } as never, actor })).toEqual([`employee:${empId}`, "tasks"]);
    expect(streamChannels({ grant: { scopes: ["approvals", "chat", "tasks"] } as never, actor })).toEqual([`employee:${empId}`, `chat:${empId}`, "approvals", "tasks"]);
  });

  it("relays ids-and-types events and ends soon after the browser is disconnected", async () => {
    const tok = await connect(empId);
    const { res, abort } = await openStream(tok.access_token);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    expect(res.headers.get("access-control-allow-origin")).toBe(`chrome-extension://${EXT_ID}`);
    const ready = await readUntil(res, 5000, (txt) => txt.includes("event: ready"));
    expect(ready.text).toContain("event: ready");
    expect(ready.text).toContain(`employee:${empId}`);

    const { db } = await import("@/platform/db/client");
    const { publish, channels } = await import("@/platform/realtime/publish");
    await publish(db, channels.employee(empId), { type: "notification.created", id: "00000000-0000-7000-8000-000000000001" });
    const got = await readUntil(res, 5000, (txt) => txt.includes("notification.created"));
    expect(got.text).toContain("notification.created");

    const svc = await import("@/modules/devices/service");
    const { sessionActor } = await import("../helpers/ext");
    await svc.revokeDevice(await sessionActor(empId), tok.grant_id);
    const end = await readUntil(res, 5000, (txt) => txt.includes("session.revoked"));
    expect(end.text).toContain("session.revoked");
    abort();
  });
});
