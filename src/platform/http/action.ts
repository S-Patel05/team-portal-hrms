import "server-only";
import { z } from "zod";
import { requireActor } from "../authz";
import { audit } from "../audit";
import { isAppError } from "../errors";
import { logger } from "../logger";
import { scopeOf } from "../authz/policy";
import type { Actor } from "../authz/actor";
import type { Permission } from "../authz/permissions";
import type { ActionError, ActionResult } from "./result";

export interface ActionContext<I> {
  actor: Actor;
  input: I;
}

export interface DefineActionOptions<S extends z.ZodType, O> {
  /** Stable name for logs and audit: "leave.request.create". */
  name: string;
  input: S;
  /** Coarse gate (actor must hold at least one). Fine-grained checks belong in the service. */
  permission?: Permission | Permission[];
  /** Allow during read-only "view as" (only for actions that do not mutate, e.g. stop view-as). */
  allowReadOnly?: boolean;
  /** Write an audit entry on success (sensitive mutations should audit inside the service tx instead). */
  audit?: { action: string; entity: (input: z.output<S>, output: O) => { type: string; id?: string | null }; sensitive?: boolean };
  handler: (ctx: ActionContext<z.output<S>>) => Promise<O>;
}

export function toActionError(err: unknown): ActionError {
  if (err instanceof z.ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of err.issues) {
      const key = issue.path.join(".") || "_";
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return { code: "VALIDATION", message: "Please check the highlighted fields.", fieldErrors };
  }
  if (isAppError(err)) return { code: err.code, message: err.message, fieldErrors: err.fieldErrors };
  return { code: "INTERNAL", message: "Something went wrong. Please try again." };
}

/**
 * Wrap a server action: resolve the Actor (session → active employee), validate input
 * with zod, enforce the coarse permission, refuse mutations in "view as", run the
 * handler, optionally audit, and return an `ActionResult` (never throws to the client).
 *
 *   "use server";
 *   export const approveLeave = defineAction({ name: "leave.approve", input: z.object({...}),
 *     permission: "leave.approve", handler: ({ actor, input }) => leaveService.approve(actor, input) });
 */
export function defineAction<S extends z.ZodType, O>(opts: DefineActionOptions<S, O>) {
  return async function action(raw: z.input<S>): Promise<ActionResult<O>> {
    let actor: Actor | null = null;
    try {
      actor = await requireActor();
      if (actor.readOnly && !opts.allowReadOnly) {
        return { ok: false, error: { code: "READ_ONLY", message: "You are viewing as another user. Changes are disabled." } };
      }
      if (opts.permission) {
        const perms = Array.isArray(opts.permission) ? opts.permission : [opts.permission];
        if (!perms.some((p) => scopeOf(actor!, p))) {
          await audit(actor, opts.name, { type: "action" }, { permission: perms }, { outcome: "denied" }).catch(() => undefined);
          return { ok: false, error: { code: "FORBIDDEN", message: "You do not have permission to do that." } };
        }
      }
      const input = opts.input.parse(raw);
      const output = await opts.handler({ actor, input });
      if (opts.audit) {
        await audit(actor, opts.audit.action, opts.audit.entity(input, output), {}, { sensitive: opts.audit.sensitive });
      }
      return { ok: true, data: output };
    } catch (err) {
      const error = toActionError(err);
      if (error.code === "INTERNAL") logger.error({ err, action: opts.name, actor: actor?.employeeId }, "action failed");
      else if (error.code === "FORBIDDEN" && actor) {
        await audit(actor, opts.name, { type: "action" }, {}, { outcome: "denied" }).catch(() => undefined);
      }
      return { ok: false, error };
    }
  };
}
