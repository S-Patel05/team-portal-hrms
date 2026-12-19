import "server-only";
import { and, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { auditLog } from "@/platform/audit/schema";
import { authorize } from "@/platform/authz/policy";
import { zonedInstant, addDaysToDate } from "@/platform/time";
import type { Actor } from "@/platform/authz/actor";
import { employees } from "@/modules/org/schema";
import { AUDIT_AREAS } from "./labels";

/**
 * Audit log viewer (RBAC-05), owner PEOPLE. Read-only over the append-only `audit_log`
 * (UPDATE/DELETE blocked by trigger). Requires `audit.read` (Super Admin, Admin).
 */
export const auditFilterSchema = z.object({
  actorId: z.string().uuid().optional().nullable(),
  entityType: z.string().trim().max(60).optional().nullable(),
  entityId: z.string().trim().max(80).optional().nullable(),
  action: z.string().trim().max(80).optional().nullable(),
  /** Inclusive local dates (YYYY-MM-DD) in the viewer's timezone. */
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  sensitivity: z.enum(["sensitive", "normal"]).optional().nullable(),
  outcome: z.enum(["success", "denied", "failure"]).optional().nullable(),
  q: z.string().trim().max(80).optional().nullable(),
  /** One of AUDIT_AREAS (People, Pay, Leave and time…): every action under its prefixes. */
  area: z.string().trim().max(40).optional().nullable(),
});
export type AuditFilters = z.infer<typeof auditFilterSchema>;

function whereFor(filters: AuditFilters, tz: string): SQL | undefined {
  const parts: (SQL | undefined)[] = [];
  if (filters.actorId) parts.push(or(eq(auditLog.actorEmployeeId, filters.actorId), eq(auditLog.impersonatorEmployeeId, filters.actorId), eq(auditLog.onBehalfOfEmployeeId, filters.actorId)));
  if (filters.entityType) parts.push(eq(auditLog.entityType, filters.entityType));
  if (filters.entityId) parts.push(eq(auditLog.entityId, filters.entityId));
  if (filters.action) parts.push(filters.action.endsWith("*") ? ilike(auditLog.action, `${filters.action.slice(0, -1).replace(/[%_]/g, "")}%`) : eq(auditLog.action, filters.action));
  const area = filters.area ? AUDIT_AREAS.find((a) => a.key === filters.area) : null;
  if (area) parts.push(or(...area.prefixes.map((p) => ilike(auditLog.action, `${p.replace(/[%_]/g, "\\$&")}.%`))));
  if (filters.from) parts.push(gte(auditLog.occurredAt, zonedInstant(filters.from, "00:00", tz)));
  if (filters.to) parts.push(lt(auditLog.occurredAt, zonedInstant(addDaysToDate(filters.to, 1), "00:00", tz)));
  if (filters.sensitivity) parts.push(eq(auditLog.sensitivity, filters.sensitivity));
  if (filters.outcome) parts.push(eq(auditLog.outcome, filters.outcome));
  if (filters.q) {
    const like = `%${filters.q.replace(/[%_]/g, "")}%`;
    parts.push(or(ilike(auditLog.action, like), ilike(auditLog.actorName, like), ilike(auditLog.entityId, like), ilike(auditLog.entityType, like)));
  }
  const real = parts.filter((p): p is SQL => Boolean(p));
  return real.length ? and(...real) : undefined;
}

function encodeCursor(d: Date, id: string) {
  return Buffer.from(`${d.toISOString()}|${id}`).toString("base64url");
}
function decodeCursor(c: string) {
  const [iso, id] = Buffer.from(c, "base64url").toString("utf8").split("|");
  const at = new Date(iso ?? "");
  return Number.isNaN(at.getTime()) || !id ? null : { at, id };
}

export interface AuditRow {
  id: string;
  occurredAt: Date;
  actorType: string;
  actorEmployeeId: string | null;
  actorName: string | null;
  impersonatorName: string | null;
  onBehalfOfName: string | null;
  entityName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  outcome: string;
  sensitivity: string;
  meta: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export async function queryAuditLog(actor: Actor, filters: AuditFilters, opts: { cursor?: string | null; limit?: number } = {}) {
  authorize(actor, "audit.read");
  const limit = Math.min(opts.limit ?? 50, 200);
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null;
  const where = and(
    whereFor(filters, actor.timezone),
    cur ? or(lt(auditLog.occurredAt, cur.at), and(eq(auditLog.occurredAt, cur.at), lt(auditLog.id, cur.id))) : undefined,
  );
  const rows = await db
    .select()
    .from(auditLog)
    .where(where)
    .orderBy(desc(auditLog.occurredAt), desc(auditLog.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const ids = new Set<string>();
  for (const r of page) {
    if (r.impersonatorEmployeeId) ids.add(r.impersonatorEmployeeId);
    if (r.onBehalfOfEmployeeId) ids.add(r.onBehalfOfEmployeeId);
    if (r.entityType === "employee" && r.entityId && /^[0-9a-f-]{36}$/.test(r.entityId)) ids.add(r.entityId);
  }
  const names = ids.size ? await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, [...ids])) : [];
  const byId = new Map(names.map((n) => [n.id, n.name]));
  const last = page[page.length - 1];
  return {
    rows: page.map(
      (r): AuditRow => ({
        id: r.id,
        occurredAt: r.occurredAt,
        actorType: r.actorType,
        actorEmployeeId: r.actorEmployeeId,
        actorName: r.actorName,
        impersonatorName: r.impersonatorEmployeeId ? (byId.get(r.impersonatorEmployeeId) ?? null) : null,
        onBehalfOfName: r.onBehalfOfEmployeeId ? (byId.get(r.onBehalfOfEmployeeId) ?? null) : null,
        entityName: r.entityType === "employee" && r.entityId ? (byId.get(r.entityId) ?? null) : null,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        outcome: r.outcome,
        sensitivity: r.sensitivity,
        meta: r.meta,
        ipAddress: r.ipAddress,
        userAgent: r.userAgent,
        requestId: r.requestId,
      }),
    ),
    nextCursor: rows.length > limit && last ? encodeCursor(last.occurredAt, last.id) : null,
  };
}

/** Values for the filter pickers. */
export async function auditFilterOptions(actor: Actor) {
  authorize(actor, "audit.read");
  const [actions, entities, actors] = await Promise.all([
    db.selectDistinct({ v: auditLog.action }).from(auditLog).orderBy(auditLog.action).limit(400),
    db.selectDistinct({ v: auditLog.entityType }).from(auditLog).orderBy(auditLog.entityType).limit(100),
    db
      .select({ id: employees.id, name: employees.displayName })
      .from(employees)
      .where(sql`exists (select 1 from audit_log a where a.actor_employee_id = ${employees.id})`)
      .orderBy(employees.displayName),
  ]);
  return { actions: actions.map((a) => a.v), entityTypes: entities.map((e) => e.v), actors };
}

export async function auditSummary(actor: Actor) {
  authorize(actor, "audit.read");
  const [r] = await db
    .select({
      last24h: sql<number>`count(*) filter (where ${auditLog.occurredAt} > now() - interval '24 hours')::int`,
      sensitive7d: sql<number>`count(*) filter (where ${auditLog.sensitivity} = 'sensitive' and ${auditLog.occurredAt} > now() - interval '7 days')::int`,
      denied7d: sql<number>`count(*) filter (where ${auditLog.outcome} = 'denied' and ${auditLog.occurredAt} > now() - interval '7 days')::int`,
    })
    .from(auditLog);
  return r ?? { last24h: 0, sensitive7d: 0, denied7d: 0 };
}

/** Neutralise spreadsheet formulas (PITFALLS: CSV formula injection) and quote. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : typeof value === "string" ? value : value instanceof Date ? value.toISOString() : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const EXPORT_MAX = 5000;

/** CSV export of the filtered log (audited as a sensitive read). */
export async function exportAuditCsv(actor: Actor, filters: AuditFilters): Promise<{ filename: string; csv: string; rows: number }> {
  authorize(actor, "audit.read");
  const rows = await db
    .select()
    .from(auditLog)
    .where(whereFor(filters, actor.timezone))
    .orderBy(desc(auditLog.occurredAt))
    .limit(EXPORT_MAX);
  await audit(actor, "audit.export", { type: "audit_log" }, { rows: rows.length, filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }, { sensitive: true });
  const header = ["occurred_at", "actor_type", "actor", "actor_employee_id", "impersonator_employee_id", "on_behalf_of_employee_id", "action", "entity_type", "entity_id", "outcome", "sensitivity", "meta", "ip_address", "request_id"];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [r.occurredAt, r.actorType, r.actorName, r.actorEmployeeId, r.impersonatorEmployeeId, r.onBehalfOfEmployeeId, r.action, r.entityType, r.entityId, r.outcome, r.sensitivity, r.meta, r.ipAddress, r.requestId]
        .map(csvCell)
        .join(","),
    );
  }
  const stamp = new Date().toISOString().slice(0, 10);
  return { filename: `audit-log-${stamp}.csv`, csv: lines.join("\r\n"), rows: rows.length };
}
