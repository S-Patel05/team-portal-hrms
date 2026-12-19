import { cookies, headers } from "next/headers";
import { Suspense, type CSSProperties, type ReactNode } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import type { ActorDTO } from "@/platform/authz/actor";
import { DEFAULT_REGION, type Region } from "@/platform/region";
import { RegionProvider } from "./region-context";
import { AppSidebar, type SidebarPresence } from "./app-sidebar";
import { gsCookieName, OWNER_ATTR, parseGsCookie } from "./getting-started";
import { HelpSheet } from "./help-sheet";
import { LazyCommandPalette } from "./lazy-command-palette";
import { MobileBar, MobileBarProvider } from "./mobile-bar";
import { PaletteProvider } from "./palette-context";
import { RealtimeNotifier } from "./realtime-notifier";
import { RouteFrame } from "./route-frame";
import { ConnectionBanner, LiveRegions, VisitTracker } from "./shell-extras";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { ShortcutsProvider } from "./shortcuts-provider";
import { DEFAULT_PREFS, type ShortcutPrefs } from "@/platform/shortcuts/overrides";
import { detectPlatform } from "@/platform/shortcuts/keys";
import { ThemePreferenceProvider, type ThemeChoice } from "./theme-preference";
import { TopBar } from "./top-bar";
import { ViewAsBanner } from "./view-as-banner";

/**
 * The authenticated application frame (DIRECTION-V3 §6, SURFACE-GUIDE §2):
 *   ≥ 1024px  the sidebar (nav filtered by permissions) and the 64px top bar (search, clock pill, time
 *             pill, chat, bell, avatar menu); content up to 1280px with 40px gutters.
 *   < 1024px  the phone app bar, one column with 16px gutters, and the fixed bottom bar
 *             (Home · Inbox · Clock · Chat · Menu) whose Menu sheet reaches every page.
 * Mounted once here: the skip link, one polite and one assertive live region, the command palette,
 * the shortcuts dialog, the Help sheet, the offline banner and the view-as banner.
 * Landmarks: <nav> (sidebar and bottom bar), <header> (top bar), <main> (page only).
 */
export async function AppShell({
  actor,
  slots,
  chat,
  mobileChat,
  theme = null,
  saveTheme,
  approvalsBadge,
  presence,
  shortcuts = DEFAULT_PREFS,
  overlays,
  region = DEFAULT_REGION,
  children,
}: {
  actor: ActorDTO;
  /** The organisation's zones and currencies (company settings) for client clocks and money. */
  region?: Region;
  slots?: ReactNode;
  /** Named top-bar slot for the team-chat button (src/modules/chat ChatButton). */
  chat?: ReactNode;
  /** Phone bottom-bar Chat cell with its unread dot (src/modules/chat ChatBarCell). */
  mobileChat?: ReactNode;
  /** The person's saved theme (null = never chose; the browser's choice stands). */
  theme?: ThemeChoice | null;
  /** Server action that saves a new theme choice for the person (omit in view-as sessions). */
  saveTheme?: (input: { theme: ThemeChoice }) => Promise<unknown>;
  approvalsBadge?: number;
  presence?: SidebarPresence | null;
  /** The person's keyboard shortcut preferences (KEY-02); defaults when omitted. */
  shortcuts?: ShortcutPrefs;
  /** Client overlays mounted once beside Help (the guided tour, src/modules/tour). */
  overlays?: ReactNode;
  children: ReactNode;
}) {
  const cookieStore = await cookies();
  const defaultOpen = cookieStore.get("sidebar_state")?.value !== "false";
  const gsState = parseGsCookie(cookieStore.get(gsCookieName(actor.employeeId))?.value);
  // ⌘ or Ctrl from the first paint (KEY-04); the browser confirms after hydration.
  const requestHeaders = await headers();
  const platform = detectPlatform({ userAgent: requestHeaders.get("user-agent") ?? "", userAgentData: { platform: requestHeaders.get("sec-ch-ua-platform")?.replace(/"/g, "") ?? "" } });
  return (
    <RegionProvider region={region}>
    <ThemePreferenceProvider initial={theme} save={saveTheme}>
      <PaletteProvider listenForShortcut={false}>
        <MobileBarProvider>
          <SidebarProvider defaultOpen={defaultOpen} style={{ "--sidebar-width": "var(--sidebar-w)", "--sidebar-width-icon": "4.25rem" } as CSSProperties} keyboardShortcut={false}>
            <ShortcutsProvider initialPrefs={shortcuts} initialPlatform={platform} permissions={actor.permissions} readOnly={actor.readOnly} employeeId={actor.employeeId}>
            <a
              href="#main"
              className="sr-only z-50 rounded-[var(--r-control)] bg-action px-4 py-2.5 text-ui font-semibold text-on-action focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
            >
              Skip to content
            </a>
            <AppSidebar actor={actor} permissions={actor.permissions} approvalsBadge={approvalsBadge} presence={presence} />
            <SidebarInset className="min-w-0 bg-canvas">
              {actor.impersonator && (
                <section aria-label="View-as session">
                  <ViewAsBanner targetName={actor.name} impersonatorName={actor.impersonator.name} />
                </section>
              )}
              <TopBar actor={actor} slots={slots} chat={chat} />
              <main
                id="main"
                tabIndex={-1}
                {...{ [OWNER_ATTR]: actor.employeeId }}
                className="mx-auto w-full max-w-[calc(var(--content-max-wide)+5rem)] flex-1 px-4 pt-4 pb-[calc(var(--bottombar-h)+2rem)] outline-none sm:px-6 lg:px-8 lg:pt-6 lg:pb-16 xl:px-10"
              >
                <ConnectionBanner />
                <RouteFrame>{children}</RouteFrame>
              </main>
              <MobileBar permissions={actor.permissions} chat={mobileChat} actor={actor} needsYou={approvalsBadge} />
            </SidebarInset>
            <LiveRegions />
            <RealtimeNotifier employeeId={actor.employeeId} />
            <ShortcutsDialog />
            <HelpSheet role={actor.role} permissions={actor.permissions} gsState={gsState} />
            <Suspense fallback={null}>
              <VisitTracker />
            </Suspense>
            {overlays && <Suspense fallback={null}>{overlays}</Suspense>}
            <LazyCommandPalette permissions={actor.permissions} readOnly={actor.readOnly} actorName={actor.name} timeZone={actor.timezone} />
            </ShortcutsProvider>
          </SidebarProvider>
        </MobileBarProvider>
      </PaletteProvider>
    </ThemePreferenceProvider>
    </RegionProvider>
  );
}
