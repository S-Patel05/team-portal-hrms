import "server-only";
import { db, type DbOrTx } from "../db/client";
import { getRequestMeta } from "../http/request-meta";
import { logger } from "../logger";
import type { Actor } from "../authz/actor";
import { currentAuditContext } from "./context";
import { auditLog } from "./schema";

export interface AuditEntity {
  type: string;
  id?: string | null;
}

export interface AuditOptions {
  /** Write inside the caller's transaction (required for sensitive mutations: no audit, no change). */
  tx?: DbOrTx;
  outcome?: "success" | "denied" | "failure";
  /** Sensitive reads/writes (compensation, payroll, proofs, pricing views, vault, exports). */
  sensitive?: boolean;
  /** Set when acting through an approval delegation. */
  onBehalfOfEmployeeId?: string | null;
}

/** Keys whose VALUES never enter the audit log (only the key name is kept). */
const VALUE_REDACT = /(amount|salary|price|pricing|rate|iban|account(number)?|secret|token|password|apikey|api_key|key|bank|net|gross|compensation)/i;

export function redactMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (VALUE_REDACT.test(k)) {
      out[k] = "[redacted]";
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = redactMeta(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Append an audit entry (RBAC-05). Awaited and NOT swallowed: if the insert fails the
 * caller's operation fails (fail-closed). Store ids and field names only — use
 * `meta.fields = ["bankName", …]` rather than old/new values for sensitive data.
 */
export async function audit(
  actor: Actor | null,
  action: string,
  entity: AuditEntity,
  meta: Record<string, unknown> = {},
  opts: AuditOptions = {},
): Promise<void> {
  const req = await getRequestMeta();
  const conn = opts.tx ?? db;
  // A request-scoped context (e.g. the browser-extension API) adds `via`/`grantId` to every entry.
  const ctx = currentAuditContext();
  if (ctx) meta = { ...meta, ...ctx.meta };
  await conn.insert(auditLog).values({
    actorType: actor ? actor.kind : "system",
    actorEmployeeId: actor?.kind === "user" ? actor.employeeId : null,
    actorName: actor ? actor.name : "System",
    impersonatorEmployeeId: actor?.impersonator?.employeeId ?? null,
    onBehalfOfEmployeeId: opts.onBehalfOfEmployeeId ?? null,
    action,
    entityType: entity.type,
    entityId: entity.id ?? null,
    outcome: opts.outcome ?? "success",
    sensitivity: opts.sensitive ? "sensitive" : "normal",
    meta: redactMeta(meta),
    ipAddress: req.ipAddress,
    userAgent: req.userAgent,
    requestId: req.requestId,
  });
  ctx?.written.push({ action, outcome: opts.outcome ?? "success" });
  if (opts.outcome === "denied") {
    logger.warn({ action, entity: entity.type, actor: actor?.employeeId }, "authorization denied (audited)");
  }
}

/** Audit a sensitive READ before returning data (fail-closed by construction). */
export function auditRead(actor: Actor, action: string, entity: AuditEntity, meta: Record<string, unknown> = {}) {
  return audit(actor, action, entity, meta, { sensitive: true });
}
