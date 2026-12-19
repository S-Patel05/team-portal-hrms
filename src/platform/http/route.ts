import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireActor } from "../authz";
import { scopeOf } from "../authz/policy";
import { env } from "../env";
import { logger } from "../logger";
import type { Actor } from "../authz/actor";
import type { Permission } from "../authz/permissions";
import { toActionError } from "./action";

export interface RouteContext<Q, B, P> {
  actor: Actor;
  request: NextRequest;
  query: Q;
  body: B;
  params: P;
}

export interface DefineRouteOptions<QS extends z.ZodType, BS extends z.ZodType, P> {
  name: string;
  permission?: Permission | Permission[];
  query?: QS;
  body?: BS;
  /** Mutations (non-GET) get an Origin check (route handlers lack Server Actions' CSRF protection). */
  allowReadOnly?: boolean;
  handler: (ctx: RouteContext<z.output<QS>, z.output<BS>, P>) => Promise<Response>;
}

function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return request.method === "GET" || request.method === "HEAD";
  try {
    const allowed = new URL(env().APP_URL).origin;
    return origin === allowed || origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

const STATUS: Record<string, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  READ_ONLY: 403,
  NOT_FOUND: 404,
  VALIDATION: 422,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  DOMAIN: 400,
  INTERNAL: 500,
};

/**
 * Wrap a Route Handler with the same checklist as `defineAction`: actor, permission,
 * zod-validated query/body, read-only refusal, Origin check for mutations, safe errors.
 */
export function defineRoute<QS extends z.ZodType = z.ZodType<undefined>, BS extends z.ZodType = z.ZodType<undefined>, P = Record<string, string>>(
  opts: DefineRouteOptions<QS, BS, P>,
) {
  return async function route(request: NextRequest, context: { params: Promise<P> }): Promise<Response> {
    let actor: Actor | null = null;
    try {
      const mutating = !["GET", "HEAD", "OPTIONS"].includes(request.method);
      if (mutating && !sameOrigin(request)) {
        return NextResponse.json({ error: { code: "FORBIDDEN", message: "Bad origin" } }, { status: 403 });
      }
      actor = await requireActor();
      if (mutating && actor.readOnly && !opts.allowReadOnly) {
        return NextResponse.json({ error: { code: "READ_ONLY", message: "Read-only session" } }, { status: 403 });
      }
      if (opts.permission) {
        const perms = Array.isArray(opts.permission) ? opts.permission : [opts.permission];
        if (!perms.some((p) => scopeOf(actor!, p))) {
          return NextResponse.json({ error: { code: "FORBIDDEN", message: "Forbidden" } }, { status: 403 });
        }
      }
      const query = opts.query ? opts.query.parse(Object.fromEntries(request.nextUrl.searchParams)) : undefined;
      const body = opts.body ? opts.body.parse(await request.json().catch(() => ({}))) : undefined;
      const params = (await context.params) as P;
      return await opts.handler({ actor, request, query: query as z.output<QS>, body: body as z.output<BS>, params });
    } catch (err) {
      const error = toActionError(err);
      if (error.code === "INTERNAL") logger.error({ err, route: opts.name, actor: actor?.employeeId }, "route failed");
      return NextResponse.json({ error }, { status: STATUS[error.code] ?? 500, headers: { "Cache-Control": "no-store" } });
    }
  };
}
