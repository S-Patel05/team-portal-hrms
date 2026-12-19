/** Collected raw SQL (triggers, functions) applied after drizzle-kit push. Foundation-owned. */
import { baseSqlStatements, appendOnlyTrigger, type SqlStatement } from "./sql";
import { sqlStatements as identity } from "../../modules/identity/triggers";
import { sqlStatements as org } from "../../modules/org/triggers";
import { sqlStatements as settings } from "../../modules/settings/triggers";
import { sqlStatements as auditUi } from "../../modules/audit-ui/triggers";
import { sqlStatements as notificationsUi } from "../../modules/notifications-ui/triggers";
import { sqlStatements as approvalsUi } from "../../modules/approvals-ui/triggers";
import { sqlStatements as attendance } from "../../modules/attendance/triggers";
import { sqlStatements as presence } from "../../modules/presence/triggers";
import { sqlStatements as tasks } from "../../modules/tasks/triggers";
import { sqlStatements as eod } from "../../modules/eod/triggers";
import { sqlStatements as leave } from "../../modules/leave/triggers";
import { sqlStatements as holidays } from "../../modules/holidays/triggers";
import { sqlStatements as payroll } from "../../modules/payroll/triggers";
import { sqlStatements as finance } from "../../modules/finance/triggers";
import { sqlStatements as render } from "../../modules/render/triggers";
import { sqlStatements as vault } from "../../modules/vault/triggers";
import { sqlStatements as ai } from "../../modules/ai/triggers";
import { sqlStatements as clients } from "../../modules/clients/triggers";
import { sqlStatements as engine } from "../../modules/engine/triggers";
import { sqlStatements as connectors } from "../../modules/connectors/triggers";
import { sqlStatements as specs } from "../../modules/specs/triggers";
import { sqlStatements as generation } from "../../modules/generation/triggers";
import { sqlStatements as proposals } from "../../modules/proposals/triggers";
import { sqlStatements as pricing } from "../../modules/pricing/triggers";
import { sqlStatements as exports } from "../../modules/exports/triggers";
import { sqlStatements as brandkit } from "../../modules/brandkit/triggers";
import { sqlStatements as share } from "../../modules/share/triggers";
import { sqlStatements as demos } from "../../modules/demos/triggers";

export const allSqlStatements: SqlStatement[] = [
  ...baseSqlStatements,
  appendOnlyTrigger("audit_log"),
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
