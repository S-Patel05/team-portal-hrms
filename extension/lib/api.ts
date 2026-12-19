/**
 * The typed client for /api/ext/v1, driven by the portal's route table (`EXT_ROUTES`):
 *  - `Authorization: Bearer kwx_at_…` and `credentials: "omit"` on every call (cookies are never sent),
 *  - an expired or unknown access token is refreshed once (single flight) and the call retried once,
 *  - a revoked browser or an inactive account clears the connection and is never retried,
 *  - responses are read through the route's response schema (unknown fields are dropped).
 */
import { EXT_ROUTES, type ExtBody, type ExtQuery, type ExtResponse, type ExtRouteName } from "@kw/contract";
import { apiUrl, errorFromResponse, getAccessToken, markDisconnected } from "./auth";
import { ApiError } from "./errors";
import { connectionItem, type AuthProblem } from "./storage";

export interface CallOptions<N extends ExtRouteName> {
  /** Value for the route's `:id` segment. */
  id?: string;
  query?: ExtQuery<N>;
  body?: ExtBody<N>;
  signal?: AbortSignal;
}

export function routePath(path: string, id?: string): string {
  if (!path.includes(":id")) return path;
  if (!id) throw new ApiError("invalid_request", "Missing id for this request.");
  return path.replace(":id", encodeURIComponent(id));
}

export function queryString(query: Record<string, unknown> | undefined): string {
  if (!query) return "";
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  const s = qs.toString();
  return s ? `?${s}` : "";
}

async function send(url: string, method: string, token: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  try {
    return await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "omit", cache: "no-store", signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError("offline", "");
  }
}

const RETRY_AFTER_REFRESH = new Set(["token_expired", "invalid_token"]);

/** Call one route. Throws ApiError. */
export async function api<N extends ExtRouteName>(name: N, opts: CallOptions<N> = {}): Promise<ExtResponse<N>> {
  const def = EXT_ROUTES[name];
  const conn = await connectionItem.getValue();
  if (!conn) throw new ApiError("not_connected", "");
  const url = `${apiUrl(conn.origin, routePath(def.path, opts.id))}${queryString(opts.query as Record<string, unknown> | undefined)}`;

  let token = await getAccessToken();
  let res = await send(url, def.method, token, opts.body, opts.signal);
  if (res.status === 401) {
    const err = await errorFromResponse(res);
    if (!RETRY_AFTER_REFRESH.has(err.code)) {
      if (err.disconnects) await markDisconnected(err.code as AuthProblem["code"]);
      throw err;
    }
    token = await getAccessToken({ force: true, stale: token });
    res = await send(url, def.method, token, opts.body, opts.signal);
  }
  if (!res.ok) {
    const err = await errorFromResponse(res);
    if (err.disconnects) await markDisconnected(err.code as AuthProblem["code"]);
    throw err;
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ApiError("bad_response", "");
  }
  const parsed = def.response.safeParse(json);
  if (parsed.success) return parsed.data as ExtResponse<N>;
  // A newer portal may add values this build does not know yet: keep working with what came back.
  console.warn(`[portal] ${name}: response did not match the contract`, parsed.error.issues.slice(0, 3));
  return json as ExtResponse<N>;
}
