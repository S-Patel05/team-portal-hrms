"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CircleHelp, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ActorDTO } from "@/platform/authz/actor";
import { activeNavHref, visibleNav } from "@/config/nav";
import { cn } from "@/lib/utils";
import { AREA_GLYPH } from "./area";
import { AppLogo } from "./brand";
import { CountBadge } from "./count-badge";
import type { PresenceLike } from "./glyphs";
import { openHelp } from "./help-events";
import { useBellData } from "./bell-query";
import { ShortcutHint, ShortcutKeys } from "./shortcut-keys";
import { useAriaKeyShortcuts, useHrefShortcut } from "@/platform/shortcuts/context";
import { APP_NAME } from "@/config/brand";

export interface SidebarPresence {
  status: PresenceLike;
  label: string;
}

/**
 * Sidebar (DIRECTION-V3 §4.6, §6, SURFACE-GUIDE §2): 256px on the warm --sidebar surface (232px at
 * 1024–1279, collapsible to a rail with tooltips; Cmd/Ctrl+B). Groups in daily order: Home · Inbox ·
 * My work · Chat with no heading, then Time and leave, Team, Pay, Work and Admin, each item hidden when
 * the role cannot use it. Every item has an area-coloured glyph (wayfinding) next to its label. The
 * active item is the action tint with a 600 label. Counts only where action is needed (Inbox). Help
 * sits in the footer, in the same place on every page. Phones use the bottom bar and Menu sheet.
 */
export function AppSidebar({ permissions, approvalsBadge }: { actor: ActorDTO; permissions: string[]; approvalsBadge?: number; presence?: SidebarPresence | null }) {
  const pathname = usePathname();
  const { state, setOpenMobile, isMobile, toggleSidebar } = useSidebar();
  const { data } = useBellData();
  const needsYou = data?.approvals ?? approvalsBadge ?? 0;
  const sections = visibleNav(permissions);
  const active = activeNavHref(pathname);
  const collapsed = state === "collapsed" && !isMobile;

  return (
    <Sidebar collapsible="icon" variant="sidebar" className="border-r-0!">
      <nav aria-label="Primary" data-tour="shell.sidebar" className="flex h-full min-h-0 w-full flex-col">
        <SidebarHeader className="h-16 justify-center px-5 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-0">
          <Link href="/dashboard" className="kw-control flex h-10 w-fit items-center rounded-[var(--r-control)]" aria-label={`${APP_NAME}, Home`}>
            {collapsed ? <AppLogo variant="mark" className="h-6" /> : <AppLogo className="h-[1.375rem]" />}
          </Link>
        </SidebarHeader>

        <SidebarContent className="gap-0 px-3 pt-1 pb-4 group-data-[collapsible=icon]:px-2">
          <div className="flex flex-col gap-4">
            {sections.map((section) => (
              <section key={section.id} aria-labelledby={section.title ? `nav-${section.id}` : undefined} aria-label={section.title ? undefined : "Daily"}>
                {section.title && (
                  <h2 id={`nav-${section.id}`} className="mb-1 truncate px-3 text-label text-ink-2 group-data-[collapsible=icon]:sr-only">
                    {section.title}
                  </h2>
                )}
                <ul className="flex flex-col gap-0.5">
                  {section.items.map((item) => {
                    const isActive = active === item.href;
                    const Icon = item.icon;
                    const count = item.href === "/inbox" ? needsYou : 0;
                    const link = (
                      <Link
                        href={item.href}
                        data-tour={`nav:${item.href}`}
                        onClick={() => isMobile && setOpenMobile(false)}
                        aria-current={isActive ? "page" : undefined}
                        aria-label={count ? `${item.title}, ${count} need${count === 1 ? "s" : ""} you` : undefined}
                        className={cn(
                          "kw-control relative flex min-h-10 items-center gap-3 rounded-[var(--r-control)] px-3 text-ui font-medium text-ink transition-colors duration-(--dur-hover) ease-out fine:hover:bg-raised",
                          "group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-10 group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0",
                          isActive && "bg-action-tint font-semibold text-action-tint-ink fine:hover:bg-action-tint",
                        )}
                      >
                        <Icon aria-hidden strokeWidth={2} className={cn("size-[1.1875rem] shrink-0", AREA_GLYPH[item.hue])} />
                        <span className="truncate group-data-[collapsible=icon]:sr-only">{item.title}</span>
                        {count > 0 && (
                          <CountBadge
                            count={count}
                            ring={isActive ? "surface" : "sidebar"}
                            className="ml-auto group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:-top-1 group-data-[collapsible=icon]:-right-1"
                          />
                        )}
                      </Link>
                    );
                    return (
                      <li key={item.href}>
                        {collapsed ? <NavTooltip href={item.href} title={item.title}>{link}</NavTooltip> : link}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </SidebarContent>

        <SidebarFooter className="gap-0.5 p-3 group-data-[collapsible=icon]:px-2">
          <button
            type="button"
            data-tour="shell.help"
            onClick={() => openHelp()}
            className="kw-control flex min-h-10 items-center gap-3 rounded-[var(--r-control)] px-3 text-ui font-medium text-ink transition-colors duration-(--dur-hover) fine:hover:bg-raised group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-10 group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
          >
            <CircleHelp className="size-[1.1875rem] shrink-0 text-a-slate" aria-hidden />
            <span className="flex-1 text-left group-data-[collapsible=icon]:sr-only">Help and shortcuts</span>
            <ShortcutHint id="general.shortcuts" className="group-data-[collapsible=icon]:hidden" />
          </button>
          {!isMobile && <SidebarToggle collapsed={collapsed} onToggle={toggleSidebar} />}
        </SidebarFooter>
        <SidebarRail />
      </nav>
    </Sidebar>
  );
}

/** The icon-only sidebar's tooltip: the page name and, on keyboard devices, its "Go to" keys (G then T). */
function NavTooltip({ href, title, children }: { href: string; title: string; children: ReactNode }) {
  const keys = useHrefShortcut(href);
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">
        {title}
        {keys.length > 0 && <ShortcutKeys bindings={keys} max={1} className="hidden text-current opacity-80 fine:inline-flex" capClassName="text-ink" />}
      </TooltipContent>
    </Tooltip>
  );
}

/** Collapse / expand, with the person's key for it (⌘B or Ctrl B by default) shown beside the label. */
function SidebarToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const aria = useAriaKeyShortcuts("general.sidebar");
  const button = (
    <button
      type="button"
      onClick={onToggle}
      aria-keyshortcuts={aria}
      className="kw-control flex min-h-10 items-center gap-3 rounded-[var(--r-control)] px-3 text-ui font-medium text-ink-2 transition-colors duration-(--dur-hover) fine:hover:bg-raised fine:hover:text-ink group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-10 group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
      aria-label={collapsed ? "Show the full sidebar" : "Make the sidebar narrow"}
    >
      {collapsed ? <PanelLeftOpen className="size-[1.1875rem] text-ink-3" aria-hidden /> : <PanelLeftClose className="size-[1.1875rem] text-ink-3" aria-hidden />}
      <span className="flex-1 text-left group-data-[collapsible=icon]:sr-only">Make narrow</span>
      {!collapsed && (
        <span aria-hidden>
          <ShortcutHint id="general.sidebar" />
        </span>
      )}
    </button>
  );
  if (!collapsed) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right">
        Show the full sidebar
        <ShortcutHint id="general.sidebar" className="text-current opacity-80" />
      </TooltipContent>
    </Tooltip>
  );
}
