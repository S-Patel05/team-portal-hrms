import "server-only";

/**
 * The browser-extension API, /api/ext/v1 (EXT-01..10). One router drives every route from the
 * contract's route table (`EXT_ROUTES` in src/contracts/ext.ts):
 *
 *  1. CORS: only `chrome-extension://<id>` origins from EXTENSION_IDS are answered; a request
 *     carrying any other Origin (the portal's own included) is refused before anything runs.
 *  2. Auth: `Authorization: Bearer kwx_at_…` only. Cookies are never read, so a portal session
 *     cannot reach this API and these tokens cannot reach the portal (no CSRF surface either).
 *     The token is looked up in the database on every call (revocation, deactivation).
 *  3. Scope: the connection must carry the route's scope; the actor's permissions are already
 *     clamped to the scopes, and every service re-checks with `can()` exactly as in the portal.
 *  4. Rate limits per IP (Connect codes, revokes, bad tokens; none when the IP is unknown) and per
 *     connection (reads, writes, refreshes). Bodies are read with a byte cap (2 KB on /token).
 *  5. zod validation of query and body; the response is parsed with the route's response schema,
 *     which strips every field not in the contract (the allowlist), then the legal-name guard.
 *  6. Audit: each write runs in an audit context `{ via: "extension", grantId }`, merged into every
 *     audit row the services write; a write whose service wrote none gets the mirrored portal
 *     action's row (`auditMirrors`). Denied writes are audited like `defineAction` does.
 */
import { EXT_API_VERSION, EXT_ROUTES, EXT_STREAM_PATH, type ExtRouteDef, type ExtRouteName } from "@/contracts/ext";
import { audit } from "@/platform/audit";
import { runWithAuditContext } from "@/platform/audit/context";
import { isAppError } from "@/platform/errors";
import { resolveClientIp, trustedProxyHops } from "@/platform/http/client-ip";
import { logger } from "@/platform/logger";
import { isUuid } from "@/platform/ids";
import { isAllowedOrigin } from "@/modules/devices/config";
import { ExtError, extErrors, toExtError } from "@/modules/devices/errors";
import { hit, peek, type ExtLimit } from "@/modules/devices/rate-limit";
import { grantHasScope } from "@/modules/devices/scopes";
import { authenticateAccessToken, type AuthenticatedConnection, type RequestMeta } from "@/modules/devices/service";
import { bearerToken } from "@/modules/devices/tokens";
import { corsHeaders, preflightHeaders } from "./cors";
import { scrubLegalNames } from "./egress";
import { extStream } from "./stream";
import { auditMirrors } from "./audit-mirrors";
import { handlers } from "./handlers";
import type { AuditMirror, BearerContext, BearerRouteName } from "./types";

/** Largest request body accepted (an EOD report with 80 long lines fits comfortably). */
export const MAX_BODY_BYTES = 128 * 1024;

interface CompiledRoute {
  name: ExtRouteName;
  def: ExtRouteDef;
  segments: string[];
}

const ROUTES: CompiledRoute[] = (Object.entries(EXT_ROUTES) as [ExtRouteName, ExtRouteDef][]).map(([name, def]) => ({
  name,
  def,
  segments: def.path.split("/").filter(Boolean),
}));

type Match = { route: CompiledRoute; params: { id?: string } } | { allow: string[] } | null;

/** Find the route for `method` and path segments; `{ allow }` when the path exists with other methods. */
export function matchRoute(method: string, segments: readonly string[]): Match {
  const allow: string[] = [];
  for (const route of ROUTES) {
    if (route.segments.length !== segments.length) continue;
    const params: { id?: string } = {};
    const ok = route.segments.every((s, i) => {
      if (s === ":id") {
        if (!isUuid(segments[i]!)) return false;
        params.id = segments[i]!.toLowerCase();
        return true;
      }
      return s === segments[i];
    });
    if (!ok) continue;
    if (route.def.method === method) return { route, params };
    allow.push(route.def.method);
  }
  return allow.length ? { allow } : null;
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Kw-Ext-Api": EXT_API_VERSION, ...headers },
  });
}

function errorResponse(err: ExtError, cors: Record<string, string>, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { ...cors, ...extra };
  if (err.status === 401) headers["WWW-Authenticate"] = `Bearer realm="portal", error="${err.code === "unauthenticated" ? "invalid_request" : "invalid_token"}"`;
  if (err.retryAfterSeconds) headers["Retry-After"] = String(err.retryAfterSeconds);
  return json(
    {
      error: {
        code: err.code,
        message: err.message,
        ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
        ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
      },
    },
    err.status,
    headers,
  );
}

function limit(kind: ExtLimit, key: string | null) {
  const wait = hit(kind, key);
  if (wait) throw extErrors.rateLimited(wait);
}

/** Largest body for the unauthenticated token endpoints (a refresh request is ~120 bytes). */
export const MAX_TOKEN_BODY_BYTES = 2 * 1024;

const tooLarge = () => extErrors.invalidRequest("The request is too large.");

/**
 * The body as text, reading at most `maxBytes` BYTES: the stream is cancelled as soon as more
 * arrive, so a chunked request without Content-Length is never buffered whole.
 */
export async function readBodyText(request: Request, maxBytes: number): Promise<string> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

async function readBody(request: Request, maxBytes: number): Promise<unknown> {
  const text = await readBodyText(request, maxBytes);
  if (!text.trim()) return undefined;
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) throw extErrors.invalidRequest("Send the body as JSON (Content-Type: application/json).");
  try {
    return JSON.parse(text);
  } catch {
    throw extErrors.invalidRequest("The body is not valid JSON.");
  }
}

/** A contract violation on the way out is a server bug: never a 422 for the client. */
function parseResponse(name: ExtRouteName, def: ExtRouteDef, raw: unknown): unknown {
  const r = def.response.safeParse(raw);
  if (r.success) return r.data;
  logger.error({ route: name, issues: r.error.issues.slice(0, 5) }, "extension response failed its contract");
  throw new ExtError("internal", "Something went wrong. Please try again.", 500);
}

const BAD_TOKEN_CODES = new Set(["invalid_token", "token_expired", "grant_revoked", "account_inactive", "unauthenticated"]);
/** A refresh that failed for one of these reasons counts against the client's bad-token limit. */
const BAD_REFRESH_CODES = new Set(["invalid_grant", "grant_revoked"]);

function mirrorFor(name: ExtRouteName): AuditMirror<BearerRouteName> | null {
  return ((auditMirrors as Record<string, AuditMirror<BearerRouteName> | undefined>)[name] ?? null) as AuditMirror<BearerRouteName> | null;
}

async function auditDenied(name: ExtRouteName, actor: BearerContext<BearerRouteName>["actor"], ctx: BearerContext<BearerRouteName> | null, reason: string) {
  const mirror = mirrorFor(name);
  let entity: { type: string; id?: string | null } = { type: "extension_route", id: null };
  if (mirror && ctx) {
    try {
      entity = mirror.entity(ctx, {} as never);
    } catch {
      /* the entity needs the result; keep the route */
    }
  }
  await audit(actor, mirror?.action ?? `ext.${name}`, entity, { reason, route: name }, { outcome: "denied" }).catch((err) =>
    logger.error({ err, route: name }, "could not audit a denied extension write"),
  );
}

/** `Authorization: Bearer kwx_at_…` → the connection; failed attempts count against the client's bad-token limit. */
async function authenticate(request: Request, meta: RequestMeta): Promise<AuthenticatedConnection> {
  const token = bearerToken(request.headers.get("authorization"));
  // A client already over its bad-token limit is refused before any database lookup.
  const blocked = peek("badTokenIp", meta.ip);
  if (blocked) throw extErrors.rateLimited(blocked);
  try {
    if (!token) throw extErrors.unauthenticated();
    return await authenticateAccessToken(token, meta);
  } catch (err) {
    const e = toExtError(err);
    if (BAD_TOKEN_CODES.has(e.code)) {
      const wait = hit("badTokenIp", meta.ip);
      if (wait) throw extErrors.rateLimited(wait);
    }
    throw e;
  }
}

/**
 * Handle one request under /api/ext/v1. `segments` is the path below the base
 * ("tasks", "<id>", "complete"). Never throws: every failure is a JSON error in the contract's shape.
 */
export async function handleExtRequest(request: Request, segments: readonly string[]): Promise<Response> {
  const origin = request.headers.get("origin");
  const method = request.method.toUpperCase();
  const cors = corsHeaders(origin);
  const meta: RequestMeta = {
    ip: resolveClientIp(request.headers, trustedProxyHops()),
    userAgent: request.headers.get("user-agent"),
    origin,
  };

  // Browsers: only the configured extensions. Requests without an Origin (tools, tests) still need a token.
  if (origin && !isAllowedOrigin(origin)) return errorResponse(extErrors.originNotAllowed(), {});
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: origin ? preflightHeaders(origin) : { Vary: "Origin" } });

  // The side panel's realtime feed (SSE), not a JSON route.
  if (segments.length === 1 && `/${segments[0]}` === EXT_STREAM_PATH) {
    if (method !== "GET") return errorResponse(new ExtError("method_not_allowed", "That method is not allowed here.", 405), cors, { Allow: "GET, OPTIONS" });
    try {
      const conn = await authenticate(request, meta);
      limit("readGrant", conn.grant.id);
      return extStream(request, conn, cors);
    } catch (err) {
      return errorResponse(toExtError(err), cors);
    }
  }

  const matched = matchRoute(method, segments);
  if (!matched) return errorResponse(extErrors.notFound("There is no such extension API endpoint."), cors);
  if ("allow" in matched) {
    return errorResponse(new ExtError("method_not_allowed", "That method is not allowed here.", 405), cors, { Allow: [...matched.allow, "OPTIONS"].join(", ") });
  }
  const { route, params } = matched;
  const { name, def } = route;

  let conn: AuthenticatedConnection | null = null;
  let bearerCtx: BearerContext<BearerRouteName> | null = null;
  try {
    if (def.auth === "bearer") {
      conn = await authenticate(request, meta);
      if (def.scope && !grantHasScope(conn.grant, def.scope)) {
        const denied = conn;
        if (def.write) await runWithAuditContext({ via: "extension", grantId: denied.grant.id }, () => auditDenied(name, denied.actor, null, "scope"));
        throw extErrors.insufficientScope();
      }
      limit(def.write ? "writeGrant" : "readGrant", conn.grant.id);
    }

    const query = def.query ? def.query.parse(Object.fromEntries(new URL(request.url).searchParams)) : undefined;
    const rawBody = def.body ? await readBody(request, conn ? MAX_BODY_BYTES : MAX_TOKEN_BODY_BYTES) : undefined;
    const body = def.body ? def.body.parse(rawBody) : undefined;

    if (!conn) {
      // Refreshes are limited per connection (`refreshGrant`), never per IP: a whole office
      // behind one address refreshes every 15 minutes. Failed refreshes count as bad tokens.
      const refreshing = (body as { grant_type?: unknown } | undefined)?.grant_type === "refresh_token";
      if (refreshing) {
        const blocked = peek("badTokenIp", meta.ip);
        if (blocked) throw extErrors.rateLimited(blocked);
      } else {
        limit("tokenIp", meta.ip);
      }
      const handler = handlers[name] as unknown as (ctx: unknown) => Promise<unknown>;
      try {
        const out = parseResponse(name, def, await handler({ request, meta, params, query, body, conn: null }));
        return json(out, 200, cors);
      } catch (err) {
        if (refreshing && BAD_REFRESH_CODES.has(toExtError(err).code)) hit("badTokenIp", meta.ip);
        throw err;
      }
    }

    const authed = conn;
    const ctx: BearerContext<BearerRouteName> = { request, meta, params, query: query as never, body: body as never, conn: authed, actor: authed.actor };
    bearerCtx = ctx;
    const out = await runWithAuditContext({ via: "extension", grantId: authed.grant.id }, async (actx) => {
      const handler = handlers[name] as unknown as (c: typeof ctx) => Promise<unknown>;
      const parsed = parseResponse(name, def, await handler(ctx));
      if (def.write && !actx.written.some((w) => w.outcome === "success")) {
        const mirror = mirrorFor(name);
        await audit(
          authed.actor,
          mirror?.action ?? `ext.${name}`,
          mirror ? mirror.entity(ctx, parsed as never) : { type: "extension_route", id: null },
          mirror?.meta ? mirror.meta(ctx, parsed as never) : {},
        );
      }
      return parsed;
    });
    return json(await scrubLegalNames(out, name), 200, cors);
  } catch (err) {
    const e = toExtError(err);
    if (conn && def.write && (e.code === "forbidden" || (isAppError(err) && err.code === "READ_ONLY"))) {
      await runWithAuditContext({ via: "extension", grantId: conn.grant.id }, () => auditDenied(name, conn!.actor, bearerCtx, e.code));
    }
    if (e.code === "internal") logger.error({ err, route: name, grantId: conn?.grant.id }, "extension API request failed");
    return errorResponse(e, cors);
  }
}
