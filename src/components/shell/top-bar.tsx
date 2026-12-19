import type { ReactNode } from "react";
import Link from "next/link";
import type { ActorDTO } from "@/platform/authz/actor";
import { AppLogo } from "./brand";
import { TimePill } from "./live-clock";
import { PaletteTrigger } from "./palette-trigger";
import { NavigationProgress } from "./navigation-progress";
import { NotificationsBell } from "./notifications-bell";
import { ScrolledTitle, TopBarFrame } from "./top-bar-frame";
import { UserMenu } from "./user-menu";
import { APP_NAME } from "@/config/brand";

/**
 * Top bar (DIRECTION-V3 §6, SURFACE-GUIDE §2).
 *   ≥ 1024px  64px, left to right: the visible search field · the clock pill (module slot) · the time
 *             pill "1:12 PM EST · 11:42 PM IST" (≥ 1280px) · chat · bell · avatar menu. One control per job.
 *   < 1024px  the phone app bar, 56px: the portal mark · the page title once you scroll past the
 *             page's own heading · search · avatar. Clock, Inbox and Chat live in the bottom bar.
 * The `chat` prop is the named slot for the team-chat entry (ChatButton from src/modules/chat). The
 * desktop row is only hidden (not unmounted) on phones, so the clock slot stays mounted and registers
 * the bottom bar's centre cell and its status sheet.
 */
export function TopBar({ actor, slots, chat }: { actor: ActorDTO; slots?: ReactNode; chat?: ReactNode }) {
  return (
    <TopBarFrame>
      {/* Phone app bar */}
      <div className="flex h-(--appbar-h) items-center gap-1 pr-2 pl-3 lg:hidden">
        <Link href="/dashboard" className="kw-control grid size-11 shrink-0 place-items-center rounded-[var(--r-control)]" aria-label={`${APP_NAME}, Home`}>
          <AppLogo variant="mark" className="h-6" />
        </Link>
        <ScrolledTitle />
        <PaletteTrigger compact />
        <div data-tour="shell.user-menu" className="flex">
          <UserMenu actor={actor} />
        </div>
      </div>
      {/* Desktop top bar */}
      <div className="hidden h-16 items-center gap-3 px-6 lg:flex xl:px-8">
        <PaletteTrigger className="flex-1" />
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {slots && <div className="flex items-center gap-2">{slots}</div>}
          <TimePill timeZone={actor.timezone} className="hidden xl:inline-flex" />
          {chat && (
            <div data-slot="topbar-chat" data-tour="shell.chat" className="flex items-center">
              {chat}
            </div>
          )}
          <div data-tour="shell.bell" className="flex">
            <NotificationsBell employeeId={actor.employeeId} timeZone={actor.timezone} />
          </div>
          <div data-tour="shell.user-menu" className="ml-1 flex">
            <UserMenu actor={actor} />
          </div>
        </div>
      </div>
      <NavigationProgress />
    </TopBarFrame>
  );
}
