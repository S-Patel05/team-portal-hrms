/** Every module's jobs + subscribers. Foundation-owned; modules edit their own jobs.ts. */
import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";
import { notificationJobs } from "@/platform/notifications/jobs";
import { platformJobs } from "./platform-jobs";
import { jobs as identityJobs, subscribers as identitySubs } from "@/modules/identity/jobs";
import { jobs as orgJobs, subscribers as orgSubs } from "@/modules/org/jobs";
import { jobs as settingsJobs, subscribers as settingsSubs } from "@/modules/settings/jobs";
import { jobs as auditUiJobs, subscribers as auditUiSubs } from "@/modules/audit-ui/jobs";
import { jobs as notificationsUiJobs, subscribers as notificationsUiSubs } from "@/modules/notifications-ui/jobs";
import { jobs as approvalsUiJobs, subscribers as approvalsUiSubs } from "@/modules/approvals-ui/jobs";
import { jobs as attendanceJobs, subscribers as attendanceSubs } from "@/modules/attendance/jobs";
import { jobs as presenceJobs, subscribers as presenceSubs } from "@/modules/presence/jobs";
import { jobs as tasksJobs, subscribers as tasksSubs } from "@/modules/tasks/jobs";
import { jobs as eodJobs, subscribers as eodSubs } from "@/modules/eod/jobs";
import { jobs as leaveJobs, subscribers as leaveSubs } from "@/modules/leave/jobs";
import { jobs as holidaysJobs, subscribers as holidaysSubs } from "@/modules/holidays/jobs";
import { jobs as payrollJobs, subscribers as payrollSubs } from "@/modules/payroll/jobs";
import { jobs as financeJobs, subscribers as financeSubs } from "@/modules/finance/jobs";
import { jobs as renderJobs, subscribers as renderSubs } from "@/modules/render/jobs";
import { jobs as vaultJobs, subscribers as vaultSubs } from "@/modules/vault/jobs";
import { jobs as aiJobs, subscribers as aiSubs } from "@/modules/ai/jobs";
import { jobs as clientsJobs, subscribers as clientsSubs } from "@/modules/clients/jobs";
import { jobs as engineJobs, subscribers as engineSubs } from "@/modules/engine/jobs";
import { jobs as connectorsJobs, subscribers as connectorsSubs } from "@/modules/connectors/jobs";
import { jobs as specsJobs, subscribers as specsSubs } from "@/modules/specs/jobs";
import { jobs as generationJobs, subscribers as generationSubs } from "@/modules/generation/jobs";
import { jobs as proposalsJobs, subscribers as proposalsSubs } from "@/modules/proposals/jobs";
import { jobs as pricingJobs, subscribers as pricingSubs } from "@/modules/pricing/jobs";
import { jobs as exportsJobs, subscribers as exportsSubs } from "@/modules/exports/jobs";
import { jobs as brandkitJobs, subscribers as brandkitSubs } from "@/modules/brandkit/jobs";
import { jobs as shareJobs, subscribers as shareSubs } from "@/modules/share/jobs";
import { jobs as demosJobs, subscribers as demosSubs } from "@/modules/demos/jobs";
import { jobs as chatJobs, subscribers as chatSubs } from "@/modules/chat/jobs";
import { jobs as myspaceJobs, subscribers as myspaceSubs } from "@/modules/myspace/jobs";

export const allJobs: JobDefinition[] = [
  ...platformJobs,
  ...notificationJobs,
  ...identityJobs,
  ...orgJobs,
  ...settingsJobs,
  ...auditUiJobs,
  ...notificationsUiJobs,
  ...approvalsUiJobs,
  ...attendanceJobs,
  ...presenceJobs,
  ...tasksJobs,
  ...eodJobs,
  ...leaveJobs,
  ...holidaysJobs,
  ...payrollJobs,
  ...financeJobs,
  ...renderJobs,
  ...vaultJobs,
  ...aiJobs,
  ...clientsJobs,
  ...engineJobs,
  ...connectorsJobs,
  ...specsJobs,
  ...generationJobs,
  ...proposalsJobs,
  ...pricingJobs,
  ...exportsJobs,
  ...brandkitJobs,
  ...shareJobs,
  ...demosJobs,
  ...chatJobs,
  ...myspaceJobs,
];

export const allSubscribers: EventSubscriber[] = [
  ...identitySubs,
  ...orgSubs,
  ...settingsSubs,
  ...auditUiSubs,
  ...notificationsUiSubs,
  ...approvalsUiSubs,
  ...attendanceSubs,
  ...presenceSubs,
  ...tasksSubs,
  ...eodSubs,
  ...leaveSubs,
  ...holidaysSubs,
  ...payrollSubs,
  ...financeSubs,
  ...renderSubs,
  ...vaultSubs,
  ...aiSubs,
  ...clientsSubs,
  ...engineSubs,
  ...connectorsSubs,
  ...specsSubs,
  ...generationSubs,
  ...proposalsSubs,
  ...pricingSubs,
  ...exportsSubs,
  ...brandkitSubs,
  ...shareSubs,
  ...demosSubs,
  ...chatSubs,
  ...myspaceSubs,
];
