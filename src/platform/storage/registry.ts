import "server-only";
/** File access-policy registry (every module's files.ts). Foundation-owned. */
import type { FileAccessPolicy } from "./types";
import { fileAccessPolicies as identity } from "@/modules/identity/files";
import { fileAccessPolicies as org } from "@/modules/org/files";
import { fileAccessPolicies as settings } from "@/modules/settings/files";
import { fileAccessPolicies as auditUi } from "@/modules/audit-ui/files";
import { fileAccessPolicies as notificationsUi } from "@/modules/notifications-ui/files";
import { fileAccessPolicies as approvalsUi } from "@/modules/approvals-ui/files";
import { fileAccessPolicies as attendance } from "@/modules/attendance/files";
import { fileAccessPolicies as presence } from "@/modules/presence/files";
import { fileAccessPolicies as tasks } from "@/modules/tasks/files";
import { fileAccessPolicies as eod } from "@/modules/eod/files";
import { fileAccessPolicies as leave } from "@/modules/leave/files";
import { fileAccessPolicies as holidays } from "@/modules/holidays/files";
import { fileAccessPolicies as payroll } from "@/modules/payroll/files";
import { fileAccessPolicies as finance } from "@/modules/finance/files";
import { fileAccessPolicies as render } from "@/modules/render/files";
import { fileAccessPolicies as vault } from "@/modules/vault/files";
import { fileAccessPolicies as ai } from "@/modules/ai/files";
import { fileAccessPolicies as clients } from "@/modules/clients/files";
import { fileAccessPolicies as engine } from "@/modules/engine/files";
import { fileAccessPolicies as connectors } from "@/modules/connectors/files";
import { fileAccessPolicies as specs } from "@/modules/specs/files";
import { fileAccessPolicies as generation } from "@/modules/generation/files";
import { fileAccessPolicies as proposals } from "@/modules/proposals/files";
import { fileAccessPolicies as pricing } from "@/modules/pricing/files";
import { fileAccessPolicies as exports } from "@/modules/exports/files";
import { fileAccessPolicies as brandkit } from "@/modules/brandkit/files";
import { fileAccessPolicies as share } from "@/modules/share/files";
import { fileAccessPolicies as demos } from "@/modules/demos/files";
import { fileAccessPolicies as chat } from "@/modules/chat/files";

export const allFilePolicies: FileAccessPolicy[] = [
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
  ...chat,
];

const byKind = new Map(allFilePolicies.map((p) => [p.ownerKind, p]));

export function getFilePolicy(ownerKind: string): FileAccessPolicy {
  const p = byKind.get(ownerKind);
  if (!p) throw new Error(`No file access policy for owner kind "${ownerKind}" — export one from src/modules/<m>/files.ts`);
  return p;
}
