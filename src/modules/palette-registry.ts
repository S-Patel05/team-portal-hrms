/** Every module's palette actions (client-safe). Foundation-owned. */
import type { PaletteAction } from "@/platform/palette";
import { paletteActions as identity } from "@/modules/identity/palette";
import { paletteActions as org } from "@/modules/org/palette";
import { paletteActions as settings } from "@/modules/settings/palette";
import { paletteActions as auditUi } from "@/modules/audit-ui/palette";
import { paletteActions as notificationsUi } from "@/modules/notifications-ui/palette";
import { paletteActions as approvalsUi } from "@/modules/approvals-ui/palette";
import { paletteActions as attendance } from "@/modules/attendance/palette";
import { paletteActions as presence } from "@/modules/presence/palette";
import { paletteActions as tasks } from "@/modules/tasks/palette";
import { paletteActions as eod } from "@/modules/eod/palette";
import { paletteActions as leave } from "@/modules/leave/palette";
import { paletteActions as holidays } from "@/modules/holidays/palette";
import { paletteActions as payroll } from "@/modules/payroll/palette";
import { paletteActions as finance } from "@/modules/finance/palette";
import { paletteActions as render } from "@/modules/render/palette";
import { paletteActions as vault } from "@/modules/vault/palette";
import { paletteActions as ai } from "@/modules/ai/palette";
import { paletteActions as clients } from "@/modules/clients/palette";
import { paletteActions as engine } from "@/modules/engine/palette";
import { paletteActions as connectors } from "@/modules/connectors/palette";
import { paletteActions as specs } from "@/modules/specs/palette";
import { paletteActions as generation } from "@/modules/generation/palette";
import { paletteActions as proposals } from "@/modules/proposals/palette";
import { paletteActions as pricing } from "@/modules/pricing/palette";
import { paletteActions as exports } from "@/modules/exports/palette";
import { paletteActions as brandkit } from "@/modules/brandkit/palette";
import { paletteActions as share } from "@/modules/share/palette";
import { paletteActions as demos } from "@/modules/demos/palette";
import { paletteActions as chat } from "@/modules/chat/palette";
import { paletteActions as myspace } from "@/modules/myspace/palette";
import { paletteActions as tour } from "@/modules/tour/palette";

export const modulePaletteActions: PaletteAction[] = [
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
  ...myspace,
  ...tour,
];
