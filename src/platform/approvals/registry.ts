import "server-only";
/** Approval type registry (every module's approvals.ts). Foundation-owned. */
import type { ApprovalTypeDef } from "./types";
import { approvalTypes as identity } from "@/modules/identity/approvals";
import { approvalTypes as org } from "@/modules/org/approvals";
import { approvalTypes as settings } from "@/modules/settings/approvals";
import { approvalTypes as auditUi } from "@/modules/audit-ui/approvals";
import { approvalTypes as notificationsUi } from "@/modules/notifications-ui/approvals";
import { approvalTypes as approvalsUi } from "@/modules/approvals-ui/approvals";
import { approvalTypes as attendance } from "@/modules/attendance/approvals";
import { approvalTypes as presence } from "@/modules/presence/approvals";
import { approvalTypes as tasks } from "@/modules/tasks/approvals";
import { approvalTypes as eod } from "@/modules/eod/approvals";
import { approvalTypes as leave } from "@/modules/leave/approvals";
import { approvalTypes as holidays } from "@/modules/holidays/approvals";
import { approvalTypes as payroll } from "@/modules/payroll/approvals";
import { approvalTypes as finance } from "@/modules/finance/approvals";
import { approvalTypes as render } from "@/modules/render/approvals";
import { approvalTypes as vault } from "@/modules/vault/approvals";
import { approvalTypes as ai } from "@/modules/ai/approvals";
import { approvalTypes as clients } from "@/modules/clients/approvals";
import { approvalTypes as engine } from "@/modules/engine/approvals";
import { approvalTypes as connectors } from "@/modules/connectors/approvals";
import { approvalTypes as specs } from "@/modules/specs/approvals";
import { approvalTypes as generation } from "@/modules/generation/approvals";
import { approvalTypes as proposals } from "@/modules/proposals/approvals";
import { approvalTypes as pricing } from "@/modules/pricing/approvals";
import { approvalTypes as exports } from "@/modules/exports/approvals";
import { approvalTypes as brandkit } from "@/modules/brandkit/approvals";
import { approvalTypes as share } from "@/modules/share/approvals";
import { approvalTypes as demos } from "@/modules/demos/approvals";

export const allApprovalTypes: ApprovalTypeDef[] = [
  ...identity,
  ...org,
  ...settings,
  ...auditUi,
  ...notificationsUi,
  ...approvalsUi,
  ...attendance,
  ...presence,
  ...tasks,
  ...eod,
  ...leave,
  ...holidays,
  ...payroll,
  ...finance,
  ...render,
  ...vault,
  ...ai,
  ...clients,
  ...engine,
  ...connectors,
  ...specs,
  ...generation,
  ...proposals,
  ...pricing,
  ...exports,
  ...brandkit,
  ...share,
  ...demos,
];

const byType = new Map(allApprovalTypes.map((t) => [t.type, t]));

export function getApprovalType(type: string): ApprovalTypeDef {
  const def = byType.get(type);
  if (!def) throw new Error(`Unregistered approval type "${type}" — export it from src/modules/<m>/approvals.ts`);
  return def;
}
