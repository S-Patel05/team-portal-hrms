/** Notification type registry: platform built-ins + every module's notifications.ts. */
import { logger } from "../logger";
import type { NotificationTypeDef } from "./definitions";
import { notificationTypes as identity } from "@/modules/identity/notifications";
import { notificationTypes as org } from "@/modules/org/notifications";
import { notificationTypes as settings } from "@/modules/settings/notifications";
import { notificationTypes as auditUi } from "@/modules/audit-ui/notifications";
import { notificationTypes as notificationsUi } from "@/modules/notifications-ui/notifications";
import { notificationTypes as approvalsUi } from "@/modules/approvals-ui/notifications";
import { notificationTypes as attendance } from "@/modules/attendance/notifications";
import { notificationTypes as presence } from "@/modules/presence/notifications";
import { notificationTypes as tasks } from "@/modules/tasks/notifications";
import { notificationTypes as eod } from "@/modules/eod/notifications";
import { notificationTypes as leave } from "@/modules/leave/notifications";
import { notificationTypes as holidays } from "@/modules/holidays/notifications";
import { notificationTypes as payroll } from "@/modules/payroll/notifications";
import { notificationTypes as finance } from "@/modules/finance/notifications";
import { notificationTypes as render } from "@/modules/render/notifications";
import { notificationTypes as vault } from "@/modules/vault/notifications";
import { notificationTypes as ai } from "@/modules/ai/notifications";
import { notificationTypes as clients } from "@/modules/clients/notifications";
import { notificationTypes as engine } from "@/modules/engine/notifications";
import { notificationTypes as connectors } from "@/modules/connectors/notifications";
import { notificationTypes as specs } from "@/modules/specs/notifications";
import { notificationTypes as generation } from "@/modules/generation/notifications";
import { notificationTypes as proposals } from "@/modules/proposals/notifications";
import { notificationTypes as pricing } from "@/modules/pricing/notifications";
import { notificationTypes as exports } from "@/modules/exports/notifications";
import { notificationTypes as brandkit } from "@/modules/brandkit/notifications";
import { notificationTypes as share } from "@/modules/share/notifications";
import { notificationTypes as demos } from "@/modules/demos/notifications";
import { notificationTypes as chat } from "@/modules/chat/notifications";
import { notificationTypes as devices } from "@/modules/devices/notifications";
import { notificationTypes as myspace } from "@/modules/myspace/notifications";

const builtIn: NotificationTypeDef[] = [
  { type: "approval.requested", category: "approvals", label: "Approval requested", actionable: true },
  { type: "approval.decided", category: "approvals", label: "Your request was decided", actionable: true },
  { type: "approval.delegated", category: "approvals", label: "Approvals delegated to you", actionable: true },
  { type: "system.notice", category: "system", label: "Account notice", actionable: false, mandatory: true },
  { type: "system.access_changed", category: "system", label: "Access changed", actionable: true, mandatory: true },
];

export const allNotificationTypes: NotificationTypeDef[] = [
  ...builtIn,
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
  ...devices,
  ...myspace,
];

const byType = new Map(allNotificationTypes.map((t) => [t.type, t]));

export function getNotificationType(type: string): NotificationTypeDef {
  const def = byType.get(type);
  if (def) return def;
  logger.warn({ type }, "unregistered notification type; treating as system/non-actionable");
  return { type, category: "system", label: type, actionable: false };
}
