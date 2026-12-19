import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "../db/client";
import { sessionPastAbsoluteLifetime } from "../auth/session-policy";
import { sessions } from "@/modules/identity/schema";
import { employees } from "@/modules/org/schema";
import { viewAsSessions } from "./schema";
import { loadActorForEmployee } from "./load-actor";
import type { Actor } from "./actor";

/**
 * Long-lived responses (SSE streams) authorize once at connect, so they must re-check the
 * principal on a timer (AUTH-05: a deactivated user, a revoked session or a revoked
 * alternate sign-in stops receiving data within 60 s). Tests may shorten the interval.
 */
export const streamRevalidation = { everyMs: 30_000 };

/**
 * Re-resolve the actor behind a long-lived stream from the database, exactly as
 * `getActor()` would for a new request on the same session: the session row still exists
 * and has not expired, its user is an ACTIVE employee, and permissions are reloaded. A
 * "view as" stream stays valid only while that view-as session is still open. Returns the
 * fresh Actor, or null when the stream must close (including when the session now
 * resolves to a different person than the one the stream was opened for).
 */
export async function revalidateStreamActor(actor: Actor): Promise<Actor | null> {
  // A connected browser (the Chrome extension) has no portal session: re-check its connection.
  if (actor.via?.kind === "extension") {
    const { revalidateConnectionActor } = await import("@/modules/devices/service");
    return revalidateConnectionActor(actor);
  }
  if (actor.kind !== "user" || !actor.sessionId || !actor.userId) return null;
  const [session] = await db
    .select({ id: sessions.id, userId: sessions.userId, createdAt: sessions.createdAt })
    .from(sessions)
    .where(and(eq(sessions.id, actor.sessionId), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!session || session.userId !== actor.userId) return null;
  if (sessionPastAbsoluteLifetime(session.createdAt)) return null;
  const [emp] = await db.select({ id: employees.id, status: employees.status }).from(employees).where(eq(employees.userId, session.userId)).limit(1);
  if (!emp || emp.status !== "active") return null;
  const self = await loadActorForEmployee(emp.id, { userId: session.userId, sessionId: session.id });
  if (!self) return null;

  if (actor.impersonator) {
    if (actor.impersonator.employeeId !== self.employeeId || !self.permissions.has("impersonate")) return null;
    const [viewAs] = await db
      .select({ target: viewAsSessions.targetEmployeeId })
      .from(viewAsSessions)
      .where(and(eq(viewAsSessions.sessionId, session.id), isNull(viewAsSessions.endedAt)))
      .limit(1);
    if (!viewAs || viewAs.target !== actor.employeeId) return null;
    return loadActorForEmployee(viewAs.target, {
      userId: session.userId,
      sessionId: session.id,
      readOnly: true,
      impersonator: { employeeId: self.employeeId, name: self.name },
    });
  }
  // A view-as started since the stream opened changes who this session is: close.
  if (self.employeeId !== actor.employeeId) return null;
  const [viewAs] = await db
    .select({ id: viewAsSessions.id })
    .from(viewAsSessions)
    .where(and(eq(viewAsSessions.sessionId, session.id), isNull(viewAsSessions.endedAt)))
    .limit(1);
  if (viewAs && self.permissions.has("impersonate")) return null;
  return self;
}

/**
 * Run `check` every `streamRevalidation.everyMs` with a freshly re-resolved actor; call
 * `onFail` (once) when the actor is gone or `check` throws/returns false. Returns a stop
 * function. Errors fail closed.
 */
export function startStreamRevalidation(opts: {
  actor: Actor;
  check?: (fresh: Actor) => Promise<unknown>;
  onFail: () => void;
  everyMs?: number;
}): () => void {
  let stopped = false;
  let running = false;
  const timer = setInterval(async () => {
    if (stopped || running) return;
    running = true;
    let ok = false;
    try {
      const fresh = await revalidateStreamActor(opts.actor);
      ok = fresh !== null && (opts.check ? (await opts.check(fresh)) !== false : true);
    } catch {
      ok = false;
    } finally {
      running = false;
    }
    if (!ok && !stopped) {
      stopped = true;
      clearInterval(timer);
      opts.onFail();
    }
  }, opts.everyMs ?? streamRevalidation.everyMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
