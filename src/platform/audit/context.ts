import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Request-scoped audit context. Every `audit()` written while a context is active merges the
 * context's `meta` into its own (the context wins on a clash, so a service cannot overwrite it)
 * and is recorded in `written`. The browser-extension API (/api/ext/v1) runs each request in a
 * context of `{ via: "extension", grantId }`, so the audit rows a service writes for the portal
 * action it mirrors carry where the request came from, and the router can tell whether the
 * service audited at all (EXT-10).
 */
export interface AuditContext {
  meta: Record<string, unknown>;
  written: { action: string; outcome: "success" | "denied" | "failure" }[];
}

const g = globalThis as typeof globalThis & { __kwAuditContext?: AsyncLocalStorage<AuditContext> };
const storage: AsyncLocalStorage<AuditContext> = (g.__kwAuditContext ??= new AsyncLocalStorage<AuditContext>());

export function runWithAuditContext<T>(meta: Record<string, unknown>, fn: (ctx: AuditContext) => Promise<T>): Promise<T> {
  const ctx: AuditContext = { meta: { ...meta }, written: [] };
  return storage.run(ctx, () => fn(ctx));
}

export function currentAuditContext(): AuditContext | undefined {
  return storage.getStore();
}
