import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { requirePageActor, toActorDTO } from "@/platform/authz";
import { countApprovalInbox } from "@/platform/approvals";
import { HeaderSlot as AttendanceSlot } from "@/modules/attendance/shell-slot";
import { HeaderSlot as PresenceSlot } from "@/modules/presence/shell-slot";
import { ChatBarCell, ChatButton } from "@/modules/chat/components/chat-button";
import { getMyTheme } from "@/modules/notifications-ui/service";
import { setThemeAction } from "@/modules/notifications-ui/actions";
import { getMyShortcutPrefs } from "@/modules/notifications-ui/shortcuts";
import { getMyTourProgress } from "@/modules/tour/service";
import { TourRoot } from "@/modules/tour/components/tour-root";
import { loadRegion } from "@/modules/settings/region";
import { DEFAULT_REGION } from "@/platform/region";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const actor = await requirePageActor();
  const [approvals, theme, shortcuts, tours, region] = await Promise.all([
    countApprovalInbox(actor).catch(() => 0),
    getMyTheme(actor).catch(() => null),
    getMyShortcutPrefs(actor).catch(() => undefined),
    getMyTourProgress(actor).catch(() => ({})),
    loadRegion().catch(() => DEFAULT_REGION),
  ]);
  // Status chip first, then the clock state (DIRECTION.md §6.2).
  const slots =
    AttendanceSlot || PresenceSlot ? (
      <>
        {PresenceSlot && (
          <span data-tour="shell.status" className="inline-flex">
            <PresenceSlot actor={actor} />
          </span>
        )}
        {AttendanceSlot && (
          <span data-tour="shell.clock" className="inline-flex">
            <AttendanceSlot actor={actor} />
          </span>
        )}
      </>
    ) : null;
  return (
    <AppShell actor={toActorDTO(actor)} slots={slots}
      chat={<ChatButton employeeId={actor.employeeId} />}
      mobileChat={<ChatBarCell employeeId={actor.employeeId} />}
      theme={theme}
      saveTheme={actor.readOnly ? undefined : setThemeAction}
      approvalsBadge={approvals}
      shortcuts={shortcuts}
      region={region}
      overlays={
        <TourRoot
          role={actor.role}
          permissions={[...actor.permissions.keys()]}
          initialProgress={tours}
          readOnly={actor.readOnly}
          firstName={actor.name.split(" ")[0] ?? ""}
        />
      }>
      {children}
    </AppShell>
  );
}
