"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Blocks, ChevronDown, FileDown, FileText, LayoutDashboard, MessageCircleQuestion, MessagesSquare, Plug, ScrollText, Sparkles, Library, type LucideIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ProjectTabKey = "overview" | "team" | "sources" | "specs" | "proposals" | "chat" | "elicitation" | "blueprint" | "exports" | "runs" | "connectors";

export interface ProjectTab {
  key: ProjectTabKey;
  label: string;
  /** Path segment after /projects/[id] ("" for overview). */
  segment: string;
  /** Lives under "More" (DIRECTION-V3 §9 Tabs: six or fewer, plus More). */
  more?: boolean;
  /** One plain line that says what the section is for (shown in the More menu). */
  hint?: string;
}

const ICONS: Record<ProjectTabKey, LucideIcon> = {
  overview: LayoutDashboard,
  team: MessagesSquare,
  sources: Library,
  specs: FileText,
  proposals: ScrollText,
  chat: Sparkles,
  elicitation: MessageCircleQuestion,
  blueprint: Blocks,
  exports: FileDown,
  runs: Activity,
  connectors: Plug,
};

/**
 * Project sections (DIRECTION-V3 §9 Tabs, SURFACE-GUIDE §13): at most six line tabs plus More, each an
 * icon with its word. The More menu names every hidden section with one line on what it is for, and the
 * trigger takes the current section's name when you are inside one, so you always see where you are.
 * Switching never animates. On phones the row scrolls sideways with 44px targets.
 */
export function ProjectTabs({ projectId, tabs }: { projectId: string; tabs: ProjectTab[] }) {
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  const hrefOf = (t: ProjectTab) => (t.segment ? `${base}/${t.segment}` : base);
  const isActive = (t: ProjectTab) => {
    const href = hrefOf(t);
    return t.segment ? pathname === href || pathname.startsWith(`${href}/`) : pathname === base;
  };
  const shown = tabs.filter((t) => !t.more);
  const more = tabs.filter((t) => t.more);
  const activeMore = more.find(isActive);
  const listRef = useRef<HTMLUListElement>(null);
  // Phones: bring the current tab into view at once (no animation), so you always see where you are.
  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>("[aria-current=page]");
    if (list && current) list.scrollLeft = Math.max(0, current.offsetLeft - 16);
  }, [pathname]);
  const tabClass = (active: boolean) =>
    cn(
      "-mb-px inline-flex h-11 items-center gap-2 border-b-2 px-3 text-ui whitespace-nowrap outline-none transition-[color,border-color] duration-(--dur-hover) ease-out focus-visible:rounded-t-[10px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus [&_svg]:size-[1.125rem] [&_svg]:shrink-0",
      active ? "border-action font-semibold text-ink [&_svg]:text-action-ink" : "border-transparent font-medium text-ink-2 fine:hover:text-ink [&_svg]:text-ink-3",
    );

  return (
    <nav aria-label="Project sections" className="-mx-4 mb-6 flex items-stretch border-b border-line pl-4 md:mx-0 md:pl-0 lg:mb-8">
      <ul ref={listRef} className="relative flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto [scrollbar-width:none] md:flex-none [&::-webkit-scrollbar]:hidden">
        {shown.map((t) => {
          const Icon = ICONS[t.key];
          const active = isActive(t);
          return (
            <li key={t.key} className="flex">
              <Link href={hrefOf(t)} aria-current={active ? "page" : undefined} className={tabClass(active)}>
                <Icon aria-hidden />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
      {more.length > 0 && (
          <div className="relative flex shrink-0 pr-4 before:pointer-events-none before:absolute before:inset-y-0 before:-left-6 before:w-6 before:bg-gradient-to-r before:from-transparent before:to-canvas md:pr-0 md:before:hidden">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger className={tabClass(Boolean(activeMore))} aria-label={activeMore ? `More sections, current: ${activeMore.label}` : "More sections"}>
                {activeMore ? (
                  <>
                    {(() => {
                      const Icon = ICONS[activeMore.key];
                      // Purple means AI only: the Ask AI glyph keeps it even when selected.
                      return <Icon aria-hidden className={cn(activeMore.key === "chat" && "!text-ai-ink")} />;
                    })()}
                    {activeMore.label}
                  </>
                ) : (
                  "More"
                )}
                <ChevronDown aria-hidden className="!size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                <DropdownMenuLabel className="text-meta text-ink-2">More of this project</DropdownMenuLabel>
                {more.map((t) => {
                  const Icon = ICONS[t.key];
                  const active = isActive(t);
                  return (
                    <DropdownMenuItem key={t.key} asChild className={cn("items-start py-2.5", active && "bg-action-tint")}>
                      <Link href={hrefOf(t)} aria-current={active ? "page" : undefined}>
                        <Icon aria-hidden className={cn("mt-0.5", t.key === "chat" && "!text-ai-ink")} />
                        <span className="min-w-0">
                          <span className="block font-semibold text-ink">{t.label}</span>
                          {t.hint && <span className="block text-meta font-normal text-ink-2">{t.hint}</span>}
                        </span>
                      </Link>
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
      )}
    </nav>
  );
}
