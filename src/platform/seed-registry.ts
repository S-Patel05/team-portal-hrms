/** Module seeds in a FIXED order (dependencies first). Foundation-owned. */
import type { SeedModule } from "@/platform/seed-types";
import { seed as identity } from "@/modules/identity/seed";
import { seed as org } from "@/modules/org/seed";
import { seed as settings } from "@/modules/settings/seed";
import { seed as holidays } from "@/modules/holidays/seed";
import { seed as leave } from "@/modules/leave/seed";
import { seed as attendance } from "@/modules/attendance/seed";
import { seed as presence } from "@/modules/presence/seed";
import { seed as tasks } from "@/modules/tasks/seed";
import { seed as eod } from "@/modules/eod/seed";
import { seed as payroll } from "@/modules/payroll/seed";
import { seed as finance } from "@/modules/finance/seed";
import { seed as render } from "@/modules/render/seed";
import { seed as vault } from "@/modules/vault/seed";
import { seed as ai } from "@/modules/ai/seed";
import { seed as clients } from "@/modules/clients/seed";
import { seed as engine } from "@/modules/engine/seed";
import { seed as connectors } from "@/modules/connectors/seed";
import { seed as specs } from "@/modules/specs/seed";
import { seed as generation } from "@/modules/generation/seed";
import { seed as proposals } from "@/modules/proposals/seed";
import { ledgerSeed as financeLedger } from "@/modules/finance/ledger-seed";
import { seed as pricing } from "@/modules/pricing/seed";
import { seed as exports } from "@/modules/exports/seed";
import { seed as brandkit } from "@/modules/brandkit/seed";
import { seed as share } from "@/modules/share/seed";
import { seed as demos } from "@/modules/demos/seed";
import { seed as chat } from "@/modules/chat/seed";
import { seed as auditUi } from "@/modules/audit-ui/seed";
import { seed as notificationsUi } from "@/modules/notifications-ui/seed";
import { seed as approvalsUi } from "@/modules/approvals-ui/seed";
import { seed as myspace } from "@/modules/myspace/seed";

export const moduleSeeds: (SeedModule | null)[] = [
  identity,
  org,
  settings,
  holidays,
  leave,
  attendance,
  presence,
  payroll,
  finance,
  render,
  vault,
  ai,
  clients,
  engine,
  connectors,
  specs,
  // Action items link to seeded ENGINE projects and SPECS requirements; EOD prefill reads items.
  tasks,
  eod,
  generation,
  proposals,
  // The cash book bills seeded clients and projects, and posts payroll and expenses (FINX-02..10).
  financeLedger,
  pricing,
  exports,
  brandkit,
  share,
  demos,
  // Team chat seeds conversations in seeded projects, teams and action items.
  chat,
  auditUi,
  notificationsUi,
  approvalsUi,
  // Private to-dos, notes and reminders for Ravi M (ME-01..04); nothing else reads them.
  myspace,
];
