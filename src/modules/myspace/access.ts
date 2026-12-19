/**
 * The My space privacy gate (ME-01). Pure: unit-tested without a database.
 *
 * Only the person themselves, signed in as themselves, ever reaches My space. There is no
 * permission that opens someone else's: not a manager's team scope, not an admin's, not a Super
 * Admin's, and not "view as" (a read-only session that looks like the target). Every service
 * query is also keyed on the owner's own employee id, so a row id from someone else's space reads
 * as "not found" rather than "forbidden" (it does not confirm the row exists).
 */
import { ForbiddenError, ReadOnlyError } from "@/platform/errors";
import type { Actor } from "@/platform/authz/actor";

export const PRIVATE_MESSAGE = "My space is private. Only its owner can open it, signed in as themselves.";

/** The connected-browser scope that opens My space through /api/ext/v1. */
export const MYSPACE_EXT_SCOPE = "myspace";

/** Can this actor open their OWN My space right now? (No one can open anyone else's.) */
export function canUseMySpace(actor: Pick<Actor, "kind" | "impersonator" | "via">): boolean {
  if (actor.kind !== "user") return false;
  if (actor.impersonator) return false;
  if (actor.via?.kind === "extension" && !actor.via.scopes.includes(MYSPACE_EXT_SCOPE)) return false;
  return true;
}

/** The owner id every query is keyed on. Throws for anyone who is not signed in as themselves. */
export function ownerOf(actor: Actor, opts: { write?: boolean } = {}): string {
  if (!canUseMySpace(actor)) throw new ForbiddenError(PRIVATE_MESSAGE);
  if (opts.write && actor.readOnly) throw new ReadOnlyError();
  return actor.employeeId;
}
