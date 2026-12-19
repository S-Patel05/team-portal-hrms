import { vi } from "vitest";
import { accessTokenItem, connectionItem, refreshTokenItem } from "@/lib/storage";

export const ORIGIN = "http://localhost:3943";
export const GRANT_ID = "3f2b8c1e-4d5a-4f6b-9c7d-8e9f0a1b2c3d";
export const EXT_ID = "gdmfoeiepoeihbmojfjppemjcgnhfdpa";

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

export function extError(status: number, code: string, message = "Nope.", extra: Record<string, unknown> = {}): Response {
  return json(status, { error: { code, message, ...extra } });
}

export function tokenBody(n: number, over: Record<string, unknown> = {}) {
  return {
    token_type: "Bearer",
    access_token: `kwx_at_${n}`,
    expires_in: 900,
    refresh_token: `kwx_rt_${n}`,
    refresh_expires_in: 30 * 24 * 3600,
    scope: "attendance presence tasks leave approvals notifications eod chat",
    grant_id: GRANT_ID,
    ...over,
  };
}

export interface FetchCall {
  url: string;
  init: RequestInit;
  body: unknown;
  headers: Record<string, string>;
}

/** Replace global fetch; the handler answers each call. */
export function mockFetch(handler: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const call: FetchCall = { url: String(input), init, headers, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    return handler(call);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

/** A connected browser with an access token that expires in `accessMs`. */
export async function connected({ access = "kwx_at_old", accessMs = 10 * 60_000, refresh = "kwx_rt_old" } = {}) {
  await connectionItem.setValue({ origin: ORIGIN, grantId: GRANT_ID, scope: "attendance tasks", connectedAt: new Date().toISOString() });
  await accessTokenItem.setValue({ token: access, expiresAt: Date.now() + accessMs });
  await refreshTokenItem.setValue({ token: refresh, expiresAt: Date.now() + 30 * 24 * 3600_000 });
}
