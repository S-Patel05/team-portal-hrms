import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent } from "react";
import { browser } from "wxt/browser";
import { ArrowUpRight, PanelRight, Settings, WifiOff } from "lucide-react";
import type { MeResponse } from "@kw/contract";
import { isApiError, messageOf } from "@/lib/errors";
import { portalUrl } from "@/lib/portal";
import { captureDraftItem, type CaptureDraft, type Connection } from "@/lib/storage";
import { useLiveStream, useMe, useSummary } from "../data";
import { useOnline } from "../hooks";
import { cn } from "../ui/cn";
import { Avatar, ErrorLine, Skeleton } from "../ui/display";
import { ApprovalsTab } from "./approvals";
import { CaptureSection } from "./capture";
import { ClockBand } from "./clock-band";
import { EodSection } from "./eod";
import { ChatSummary, NotificationsSection } from "./inbox";
import { LeaveTab } from "./leave";
import { StatusButton, StatusPicker, useStatus } from "./status";
import { TasksSection } from "./tasks";
import { MySpaceTab } from "./myspace";
import { todayIn } from "@/lib/format";

export type Surface = "panel" | "popup";
type TabId = "today" | "mine" | "leave" | "approvals" | "inbox";

interface TabDef {
  id: TabId;
  label: string;
  count?: number;
  countTone?: "brand" | "alert";
}

function tabsFor(me: MeResponse, counts: { approvals: number; inbox: number }): TabDef[] {
  const out: TabDef[] = [];
  if (me.can.tasks || me.can.eod) out.push({ id: "today", label: "Today" });
  if (me.can.myspace) out.push({ id: "mine", label: "My space" });
  if (me.can.leave) out.push({ id: "leave", label: "Leave" });
  if (me.can.approve) out.push({ id: "approvals", label: "Approvals", count: counts.approvals, countTone: "brand" });
  if (me.can.notifications || me.can.chat) out.push({ id: "inbox", label: "Inbox", count: counts.inbox, countTone: "alert" });
  return out;
}

/** The connected app: header, clock band, text tabs with counts, and the tab's content. */
export function Shell({ surface, connection }: { surface: Surface; connection: Connection }) {
  const me = useMe();
  const summary = useSummary();
  const online = useOnline();
  const live = useLiveStream(Boolean(me.data));
  const status = useStatus(Boolean(me.data?.can.status));
  const statusPanelId = useId();
  const [statusOpen, setStatusOpen] = useState(false);
  const statusButtonRef = useRef<HTMLButtonElement>(null);
  // Closing the picker (Close, Save, Clear, Escape) returns focus to the button that opened it.
  const closeStatus = () => {
    setStatusOpen(false);
    requestAnimationFrame(() => statusButtonRef.current?.focus());
  };
  const [tab, setTab] = useState<TabId>("today");
  const [windowId, setWindowId] = useState<number | null>(null);

  useEffect(() => {
    if (surface === "popup") void browser.windows.getCurrent().then((w) => setWindowId(w.id ?? null));
  }, [surface]);

  // A page saved from the right-click menu or the shortcut opens on Today.
  useEffect(() => {
    const show = (d: CaptureDraft | null) => {
      if (d && Date.now() - d.at < 30 * 60_000) setTab("today");
    };
    void captureDraftItem.getValue().then(show);
    return captureDraftItem.watch(show);
  }, []);

  if (me.isPending) return <ShellSkeleton />;
  if (me.isError || !me.data) {
    if (isApiError(me.error) && me.error.disconnects) return <ShellSkeleton />;
    return (
      <main className="p-4">
        <ErrorLine message={`Couldn’t load the portal. ${messageOf(me.error)}`} onRetry={() => void me.refetch()} />
      </main>
    );
  }

  const m = me.data;
  const s = summary.data;
  const tabs = tabsFor(m, { approvals: s?.approvalsWaiting ?? 0, inbox: (s?.notificationsUnread ?? 0) + (s?.chatUnread ?? 0) });
  const active = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? "today");
  const origin = connection.origin;
  const today = todayIn(m.timezone);

  const openSidePanel = () => {
    if (windowId === null) return;
    // Called straight from the click (Chrome needs the gesture), then the popup closes itself.
    void browser.sidePanel.open({ windowId }).then(() => window.close());
  };

  return (
    <div className="flex flex-1 flex-col" data-live={live}>
      {!online && (
        <p role="status" className="flex items-center gap-2 bg-warning-soft px-4 py-2 text-cell font-medium text-warning">
          <WifiOff aria-hidden className="size-4 shrink-0" />
          You’re offline. Actions are off until you’re back online.
        </p>
      )}

      <header className="flex items-center gap-2.5 border-b border-border bg-card px-4 py-3">
        <Avatar name={m.name} initials={m.initials} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-ui font-semibold text-foreground">{m.name}</h1>
          <p className="truncate text-2xs text-muted-foreground">{m.roleLabel}</p>
        </div>
        {m.can.status && (
          <StatusButton buttonRef={statusButtonRef} status={status.data?.current} open={statusOpen} onToggle={() => setStatusOpen((v) => !v)} controls={statusPanelId} />
        )}
      </header>

      {statusOpen && status.data && <StatusPicker id={statusPanelId} data={status.data} onClose={closeStatus} />}

      <main className="flex flex-1 flex-col">
        {m.can.clock && <ClockBand me={m} origin={origin} />}

        {tabs.length > 0 && <TabBar tabs={tabs} active={active} onChange={setTab} />}

        <div
          id={`panel-${active}`}
          role={tabs.length > 0 ? "tabpanel" : undefined}
          aria-labelledby={tabs.length > 0 ? `tab-${active}` : undefined}
          className="flex-1 px-3 pt-4 pb-8"
        >
          {active === "today" && (
            <div className="grid gap-5">
              {m.can.tasks && <TasksSection me={m} origin={origin} />}
              {(m.can.tasks || m.can.myspace) && <CaptureSection today={today} canTasks={m.can.tasks} canMySpace={m.can.myspace} />}
              {m.can.eod && <EodSection timeZone={m.timezone} origin={origin} />}
            </div>
          )}
          {active === "mine" && <MySpaceTab origin={origin} />}
          {active === "leave" && <LeaveTab timeZone={m.timezone} origin={origin} />}
          {active === "approvals" && <ApprovalsTab timeZone={m.timezone} origin={origin} />}
          {active === "inbox" && (
            <div className="grid gap-5">
              {m.can.chat && <ChatSummary origin={origin} />}
              {m.can.notifications && <NotificationsSection timeZone={m.timezone} origin={origin} />}
            </div>
          )}
        </div>
      </main>

      {/* Plain-word links instead of icon-only buttons (NOTES §9: readers of English as a second language). */}
      <footer className="sticky bottom-0 z-20 flex h-11 shrink-0 items-center border-t border-border bg-card px-1.5">
        {surface === "popup" && (
          <FooterButton onClick={openSidePanel} disabled={windowId === null} title="Keep the portal open beside your work">
            <PanelRight aria-hidden />
            Side panel
          </FooterButton>
        )}
        <FooterButton onClick={() => void browser.tabs.create({ url: portalUrl(origin, "/dashboard") })} title="Open the portal in a new tab">
          <ArrowUpRight aria-hidden />
          Open portal
        </FooterButton>
        <FooterButton onClick={() => void browser.runtime.openOptionsPage()} className="ml-auto" title="Extension settings">
          <Settings aria-hidden />
          Settings
        </FooterButton>
      </footer>
    </div>
  );
}

function FooterButton({ className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-sm px-2.5 text-cell font-medium text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground disabled:opacity-50 [&_svg]:size-4",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

function TabBar({ tabs, active, onChange }: { tabs: TabDef[]; active: TabId; onChange: (id: TabId) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + step + tabs.length) % tabs.length;
    const t = tabs[next]!;
    onChange(t.id);
    refs.current[t.id]?.focus();
  };
  return (
    <div role="tablist" aria-label="Sections" className="sticky top-0 z-20 flex shrink-0 overflow-x-auto border-b border-border bg-card px-1 [scrollbar-width:none]">
      {tabs.map((t, i) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            id={`tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={on ? `panel-${t.id}` : undefined}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "relative flex h-11 flex-auto shrink-0 items-center justify-center gap-1.5 px-2.5 text-ui font-medium whitespace-nowrap transition-colors duration-150",
              on ? "text-signal-text" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span>{t.label}</span>
            {!!t.count && t.count > 0 && (
              <span
                className={cn(
                  "min-w-5 rounded-full px-1.5 py-px text-center text-2xs font-semibold tabular",
                  t.countTone === "alert" ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground",
                )}
              >
                {t.count > 99 ? "99+" : t.count}
                <span className="sr-only"> {t.countTone === "alert" ? "unread" : "waiting"}</span>
              </span>
            )}
            {on && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-primary" />}
          </button>
        );
      })}
    </div>
  );
}

function ShellSkeleton() {
  return (
    <div aria-busy aria-label="Loading the portal">
      <div className="flex items-center gap-3 border-b border-border bg-card px-4 py-3">
        <Skeleton className="size-9 rounded-full" />
        <div className="flex-1">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="mt-1.5 h-3 w-20" />
        </div>
        <Skeleton className="h-8 w-24 rounded-full" />
      </div>
      <div className="border-b border-border bg-card px-4 py-4">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-3 h-9 w-32" />
        <Skeleton className="mt-4 h-11 w-full" />
      </div>
      <div className="grid gap-3 px-3 pt-4">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-16 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-lg" />
      </div>
    </div>
  );
}
