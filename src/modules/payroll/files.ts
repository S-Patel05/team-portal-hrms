import { and, eq, inArray, isNull } from "drizzle-orm";
import type { FileAccessPolicy } from "@/platform/storage/types";
import type { Actor } from "@/platform/authz/actor";
import { db } from "@/platform/db/client";
import { disbursements, payrollRuns, salarySlips } from "./schema";
import { canPayroll } from "./internal";

/**
 * Payroll private-file policies (PITFALLS B1). Each checks the CONCRETE resource:
 *  - payroll.slip (ownerId = slip id): payroll staff, or the slip's own employee once the run is published.
 *  - payroll.disbursement-proof (ownerId = run item id): payroll staff, or the paid employee once published.
 *  - payroll.remittance-proof (ownerId = run id): payroll staff and finance viewers only.
 *  - payroll.slip-asset (signature / stamp): slip-layout admins only.
 * Every download is audited.
 */
/** Payroll staff = a payroll permission at ORG scope; a narrow per-user grant opens nobody's slip. */
const staff = (actor: Actor) => (["payroll.prepare", "payroll.approve", "payroll.disburse", "payroll.publish"] as const).some((p) => canPayroll(actor, p));

export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: "payroll.slip",
    auditDownloads: true,
    async canRead(actor, file) {
      if (staff(actor)) return true;
      if (!file.ownerId || !actor.permissions.has("salary.self")) return false;
      const [row] = await db
        .select({ employeeId: salarySlips.employeeId })
        .from(salarySlips)
        .innerJoin(payrollRuns, eq(payrollRuns.id, salarySlips.runId))
        .where(and(eq(salarySlips.id, file.ownerId), eq(salarySlips.pdfFileId, file.id), inArray(payrollRuns.status, ["published", "closed"])));
      return row?.employeeId === actor.employeeId;
    },
  },
  {
    ownerKind: "payroll.disbursement-proof",
    auditDownloads: true,
    async canRead(actor, file) {
      if (staff(actor) || actor.permissions.get("finance.view") === "org") return true;
      if (!actor.permissions.has("salary.self")) return false;
      const [row] = await db
        .select({ employeeId: disbursements.employeeId })
        .from(disbursements)
        .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
        .where(and(eq(disbursements.proofFileId, file.id), isNull(disbursements.voidedAt), inArray(payrollRuns.status, ["published", "closed"])));
      return row?.employeeId === actor.employeeId;
    },
  },
  {
    ownerKind: "payroll.remittance-proof",
    auditDownloads: true,
    canRead: (actor) => staff(actor) || actor.permissions.get("finance.view") === "org",
  },
  {
    ownerKind: "payroll.slip-asset",
    auditDownloads: true,
    allowInline: true,
    canRead: (actor) => actor.permissions.has("settings.manage") || actor.permissions.has("compensation.manage"),
  },
];
