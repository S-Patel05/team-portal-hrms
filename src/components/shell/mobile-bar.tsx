"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { House, Inbox, Menu, Search, type LucideIcon } from "lucide-react";
import type { ActorDTO } from "@/platform/authz/actor";
import { cn } from "@/lib/utils";
import { useBellData } from "./bell-query";
import { CountBadge, NewDot } from "./count-badge";
import { MenuSheet } from "./menu-sheet";
import { usePalette } from "./palette-context";

/**
 * Phone bottom bar (DIRECTION-V3 §3 Q5, §9): below 1024px, the SAME five cells on every page so daily
 * actions never move: Home · Inbox (count) · Clock · Chat (dot) · Menu. Clock is the labelled centre,
 * the state word over the time ("Working / 4h 08m"), tinted by state and never a solid fill; it opens
 * the status sheet the attendance control registers with `slot: "clock"`. Without attendance the centre
 * is Search. Menu opens a sheet with every page for the role. A screen's own primary action
 * (`useMobileNode` without a slot) renders as a sticky action bar just above the bottom bar.
 * Desktop never renders it.
 */
export type MobileFamily = "daily" | "eod" | "leave" | "approvals" | "people" | "engine" | "other";

export type ClockTone = "action" | "ok" | "wait" | "teal" | "neutral";

export interface MobileNode {
  label: string;
  /** Visible label when `label` is longer (the accessible name still contains it). */
  short?: string;
  icon: LucideIcon;
  onSelect?: () => void;
  href?: string;
  disabled?: boolean;
  /** Families this node applies to (default: every family). Ignored for the clock slot. */
  when?: MobileFamily[];
  /** "clock" = the bar's centre cell; omitted = the screen's sticky in-page action. */
  slot?: "clock";
  /** Clock slot: the state word over the time ("Working" / "4h 08m") and its tint. */
  state?: { word: string; detail?: string; tone: ClockTone };
}

type Ctx = { clock: MobileNode | null; page: MobileNode | null; setClock: (n: MobileNode | null) => void; setPage: (n: MobileNode | null) => void };
const MobileBarContext = createContext<Ctx | null>(null);

export function MobileBarProvider({ children }: { children: ReactNode }) {
  const [clock, setClock] = useState<MobileNode | null>(null);
  const [page, setPage] = useState<MobileNode | null>(null);
  const value = useMemo(() => ({ clock, page, setClock, setPage }), [clock, page]);
  return <MobileBarContext.Provider value={value}>{children}</MobileBarContext.Provider>;
}

/** Register this screen's primary action (or, with `slot: "clock"`, the centre cell) while mounted. */
export function useMobileNode(node: MobileNode | null) {
  const ctx = useContext(MobileBarContext);
  const isClock = node?.slot === "clock";
  const set = ctx ? (isClock ? ctx.setClock : ctx.setPage) : undefined;
  const key = node
    ? `${node.slot ?? ""}|${node.label}|${node.href ?? ""}|${node.disabled ? 1 : 0}|${(node.when ?? []).join(",")}|${node.state ? `${node.state.word}/${node.state.detail ?? ""}/${node.state.tone}` : ""}`
    : "";
  useEffect(() => {
    if (!set || !node) return;
    set(node);
    return () => set(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, key]);
}

export function familyOf(pathname: string): MobileFamily {
  const p = pathname;
  if (p === "/dashboard" || p.startsWith("/attendance") || p.startsWith("/timesheets") || p.startsWith("/team/now")) return "daily";
  if (p.startsWith("/eod") || p.startsWith("/tasks")) return "eod";
  if (p.startsWith("/leave")) return "leave";
  if (p.startsWith("/approvals") || p.startsWith("/inbox") || p.startsWith("/notifications")) return "approvals";
  if (p.startsWith("/directory") || p.startsWith("/people") || p.startsWith("/teams") || p.startsWith("/org-chart") || p.startsWith("/profile")) return "people";
  if (p.startsWith("/clients") || p.startsWith("/projects") || p.startsWith("/specs") || p.startsWith("/reviews")) return "engine";
  return "other";
}

/** Shared look for bottom-bar cells (exported for the chat cell): icon in a pill that tints when active, 13px word. */
export function mobileCellClass(active: boolean) {
  return cn(
    "kw-control group/cell relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-[14px] text-meta leading-none font-semibold text-ink-2",
    active && "text-ink",
  );
}

/** One bottom-bar cell: icon, word, and an optional count (Inbox) or dot (Chat). */
export function MobileCell({
  href,
  label,
  icon: Icon,
  active,
  count,
  dot,
  ariaLabel,
  onClick,
}: {
  href?: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  count?: number;
  dot?: boolean;
  ariaLabel?: string;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <span aria-hidden className={cn("relative grid h-8 w-14 place-items-center rounded-full transition-colors duration-(--dur-hover)", active && "bg-action-tint text-action-tint-ink")}>
        <Icon className="size-[1.375rem]" strokeWidth={2} />
        {count ? <CountBadge count={count} ring="overlay" className="absolute -top-1 right-1" /> : dot ? <NewDot ring="overlay" className="absolute top-0.5 right-3" /> : null}
      </span>
      {label}
    </>
  );
  if (href)
    return (
      <Link href={href} className={mobileCellClass(active)} aria-current={active ? "page" : undefined} aria-label={ariaLabel}>
        {inner}
      </Link>
    );
  return (
    <button type="button" onClick={onClick} className={mobileCellClass(active)} aria-label={ariaLabel}>
      {inner}
    </button>
  );
}

const CLOCK_TONE: Record<ClockTone, string> = {
  action: "bg-action-tint text-action-tint-ink",
  ok: "bg-ok-bg text-ok-ink",
  wait: "bg-wait-bg text-wait-ink",
  teal: "bg-a-teal-tile text-ink",
  neutral: "bg-neutral-bg text-neutral-ink",
};

export function MobileBar({
  permissions,
  chat,
  actor,
  needsYou = 0,
}: {
  permissions: string[];
  /** The Chat cell with its unread dot (src/modules/chat). */
  chat?: ReactNode;
  /** For the Menu sheet (profile, every page for the role). */
  actor?: ActorDTO;
  /** Requests waiting for this person at render time; the live count comes from the bell's data. */
  needsYou?: number;
}) {
  const pathname = usePathname();
  const palette = usePalette();
  const ctx = useContext(MobileBarContext);
  const [menuOpen, setMenuOpen] = useState(false);
  const { data } = useBellData();
  const count = data?.approvals ?? needsYou;
  const family = familyOf(pathname);
  const page = ctx?.page && (!ctx.page.when || ctx.page.when.includes(family)) ? ctx.page : null;
  const clock = ctx?.clock ?? null;
  const PageIcon = page?.icon;
  void permissions;

  useEffect(() => {
    const root = document.documentElement;
    if (page) root.dataset.pageAction = "1";
    else delete root.dataset.pageAction;
    return () => {
      delete root.dataset.pageAction;
    };
  }, [page]);

  const centre = clock?.state ? (
    <button
      type="button"
      onClick={() => !clock.disabled && clock.onSelect?.()}
      aria-disabled={clock.disabled || undefined}
      aria-label={`${clock.state.word}${clock.state.detail ? `, ${clock.state.detail}` : ""}. ${clock.label}`}
      className={cn(
        "kw-control kw-press mx-0.5 flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[16px] px-1 text-center leading-tight",
        CLOCK_TONE[clock.state.tone],
      )}
    >
      <span className="text-[0.8125rem] font-bold">{clock.state.word}</span>
      {clock.state.detail && <span className="tabular text-[0.8125rem] font-semibold">{clock.state.detail}</span>}
    </button>
  ) : (
    <MobileCell label="Search" icon={Search} active={false} onClick={() => palette.setOpen(true)} ariaLabel="Search people, pages and requests" />
  );

  return (
    <>
      {page && PageIcon && (
        <div data-sticky-action className="fixed inset-x-0 bottom-(--bottombar-h) z-30 border-t border-line bg-overlay px-4 pt-2.5 pb-3 lg:hidden">
          {page.href && !page.onSelect ? (
            <Link
              href={page.href}
              aria-disabled={page.disabled || undefined}
              className="kw-press flex h-12 w-full items-center justify-center gap-2 rounded-[var(--r-control)] bg-action px-4 text-body font-semibold text-on-action aria-disabled:bg-disabled-fill aria-disabled:text-disabled-ink [&_svg]:size-5"
            >
              <PageIcon aria-hidden />
              {page.label}
            </Link>
          ) : (
            <button
              type="button"
              aria-disabled={page.disabled || undefined}
              onClick={() => !page.disabled && page.onSelect?.()}
              className="kw-press flex h-12 w-full items-center justify-center gap-2 rounded-[var(--r-control)] bg-action px-4 text-body font-semibold text-on-action aria-disabled:bg-disabled-fill aria-disabled:text-disabled-ink [&_svg]:size-5"
            >
              <PageIcon aria-hidden />
              {page.label}
            </button>
          )}
        </div>
      )}
      <nav
        aria-label="Main"
        data-tour="shell.mobile-bar"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 items-center border-t border-line bg-overlay px-1.5 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] lg:hidden"
      >
        <MobileCell href="/dashboard" label="Home" icon={House} active={pathname === "/dashboard"} />
        <MobileCell
          href="/inbox"
          label="Inbox"
          icon={Inbox}
          count={count}
          active={pathname === "/inbox" || pathname.startsWith("/notifications") || pathname.startsWith("/approvals")}
          ariaLabel={count ? `Inbox, ${count} need${count === 1 ? "s" : ""} you` : "Inbox"}
        />
        {centre}
        {chat}
        <MobileCell label="Menu" icon={Menu} active={menuOpen} onClick={() => setMenuOpen(true)} ariaLabel="Menu: every page, appearance and help" />
      </nav>
      {actor && <MenuSheet actor={actor} open={menuOpen} onOpenChange={setMenuOpen} />}
    </>
  );
}
