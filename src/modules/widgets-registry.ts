/** Every module's dashboard widgets. Foundation-owned. */
import type { DashboardWidget } from "@/platform/dashboard";
import { widgets as identity } from "@/modules/identity/widgets";
import { widgets as org } from "@/modules/org/widgets";
import { widgets as settings } from "@/modules/settings/widgets";
import { widgets as auditUi } from "@/modules/audit-ui/widgets";
import { widgets as notificationsUi } from "@/modules/notifications-ui/widgets";
import { widgets as approvalsUi } from "@/modules/approvals-ui/widgets";
import { widgets as attendance } from "@/modules/attendance/widgets";
import { widgets as presence } from "@/modules/presence/widgets";
import { widgets as tasks } from "@/modules/tasks/widgets";
import { widgets as eod } from "@/modules/eod/widgets";
import { widgets as leave } from "@/modules/leave/widgets";
import { widgets as holidays } from "@/modules/holidays/widgets";
import { widgets as payroll } from "@/modules/payroll/widgets";
import { widgets as finance } from "@/modules/finance/widgets";
import { widgets as render } from "@/modules/render/widgets";
import { widgets as vault } from "@/modules/vault/widgets";
import { widgets as ai } from "@/modules/ai/widgets";
import { widgets as clients } from "@/modules/clients/widgets";
import { widgets as engine } from "@/modules/engine/widgets";
import { widgets as connectors } from "@/modules/connectors/widgets";
import { widgets as specs } from "@/modules/specs/widgets";
import { widgets as generation } from "@/modules/generation/widgets";
import { widgets as proposals } from "@/modules/proposals/widgets";
import { widgets as pricing } from "@/modules/pricing/widgets";
import { widgets as exports } from "@/modules/exports/widgets";
import { widgets as brandkit } from "@/modules/brandkit/widgets";
import { widgets as share } from "@/modules/share/widgets";
import { widgets as demos } from "@/modules/demos/widgets";
import { widgets as myspace } from "@/modules/myspace/widgets";

export const moduleWidgets: DashboardWidget[] = [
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
  ...myspace,
].sort((a, b) => a.order - b.order);
