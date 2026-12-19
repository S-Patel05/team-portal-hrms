import type { z } from "zod";
import type { EXT_ROUTES, ExtRouteName } from "@/contracts/ext";
import type { Actor } from "@/platform/authz/actor";
import type { AuthenticatedConnection, RequestMeta } from "@/modules/devices/service";

type RouteOf<N extends ExtRouteName> = (typeof EXT_ROUTES)[N];
type QueryOf<N extends ExtRouteName> = RouteOf<N> extends { query: infer Q extends z.ZodType } ? z.output<Q> : undefined;
type BodyOf<N extends ExtRouteName> = RouteOf<N> extends { body: infer B extends z.ZodType } ? z.output<B> : undefined;
/** What a handler returns: parsed by the route's response schema (the allowlist) before it leaves. */
export type ResultOf<N extends ExtRouteName> = z.input<RouteOf<N>["response"]>;

/** Routes that need `Authorization: Bearer kwx_at_…`. */
export type BearerRouteName = { [N in ExtRouteName]: RouteOf<N>["auth"] extends "bearer" ? N : never }[ExtRouteName];
export type PublicRouteName = Exclude<ExtRouteName, BearerRouteName>;

interface BaseContext<N extends ExtRouteName> {
  request: Request;
  meta: RequestMeta;
  /** `:id` path segment (validated as a UUID by the router). */
  params: { id?: string };
  query: QueryOf<N>;
  body: BodyOf<N>;
}

export interface PublicContext<N extends ExtRouteName> extends BaseContext<N> {
  conn: null;
}

export interface BearerContext<N extends ExtRouteName> extends BaseContext<N> {
  conn: AuthenticatedConnection;
  /** The person, clamped to the connection's scopes. Every service call uses this actor. */
  actor: Actor;
}

export type ExtHandler<N extends ExtRouteName> = (ctx: N extends BearerRouteName ? BearerContext<N> : PublicContext<N>) => Promise<ResultOf<N>>;

export type ExtHandlers = { [N in ExtRouteName]: ExtHandler<N> };

/**
 * How a write mirrors its portal action in the audit log (EXT-10). When the service already wrote
 * an audit row during the request, that row (with `via: "extension"` and `grantId` merged in by the
 * request's audit context) is the record; otherwise the router writes this one.
 */
export interface AuditMirror<N extends ExtRouteName> {
  /** The portal action's audit name ("presence.set", "tasks.create"…). */
  action: string;
  entity: (ctx: BearerContext<N>, result: ResultOf<N>) => { type: string; id?: string | null };
  meta?: (ctx: BearerContext<N>, result: ResultOf<N>) => Record<string, unknown>;
}

export type AuditMirrors = { [N in BearerRouteName]?: AuditMirror<N> };
