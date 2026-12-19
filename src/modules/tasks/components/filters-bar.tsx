"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { CircleAlert, Columns3, LayoutList, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useShortcutsOptional } from "@/platform/shortcuts/context";
import { ACTION_ITEM_STATUSES, type ActionItemStatus } from "../schema-constants";
import { PRIORITY_LABELS, STATUS_LABELS } from "../shared";
import type { ItemView } from "../validation";
import { StatusIcon } from "./item-meta";
import type { ItemLayout } from "./item-list";

export interface ViewTab {
  view: ItemView;
  label: string;
  open: number;
  overdue: number;
}

const ANY = "any";

/**
 * Views and filters (DIRECTION.md §5.8, §13.6): the three views sit on a rule as text with
 * their counts (the active one carries a 2px Ink tick), quick-filter chips show the status
 * words with their squares, the rest are quiet selects, and List ↔ Board is a segmented
 * control. Everything is mirrored in the URL so a view is shareable and survives a reload;
 * filter changes never animate.
 */
export function FiltersBar({
  tabs,
  view,
  people,
  teams,
  layout = "list",
}: {
  tabs: ViewTab[];
  view: ItemView;
  people: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  layout?: ItemLayout;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState(params.get("q") ?? "");
  const searchRef = useRef<HTMLInputElement>(null);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "" || v === ANY) next.delete(k);
      else next.set(k, v);
    }
    next.delete("new");
    startTransition(() => router.replace(`${pathname}?${next.toString()}`, { scroll: false }));
  };

  // Debounced title filter; a no-op while the field already matches the URL (so mounting never rewrites it).
  useEffect(() => {
    const next = q.trim() || null;
    if (next === (params.get("q") ?? null)) return;
    const t = setTimeout(() => update({ q: next }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  // `/` focuses the filter from anywhere on the page that is not already a field. Inside the app
  // frame the shortcut registry owns that key (people can change it or switch single keys off)
  // and finds this box by `data-shortcut-search`.
  const shortcuts = useShortcutsOptional();
  useEffect(() => {
    if (shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts]);

  const statuses = (params.get("status")?.split(",").filter(Boolean) ?? []) as ActionItemStatus[];
  const filtered = ["status", "priority", "due", "assignee", "team", "q"].some((k) => params.get(k));
  const keep = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
  const hrefFor = (v: ItemView) => keep({ view: v === "mine" ? null : v, status: null, priority: null, due: null, assignee: null, team: null, q: null, new: null });

  return (
    <div className="relative space-y-3">
      <div className="flex items-end gap-4 border-b border-line-strong">
      <nav aria-label="Task views" className="-mx-1 min-w-0 overflow-x-auto px-1">
        <ul className="-mb-px flex gap-6">
          {tabs.map((t) => {
            const active = t.view === view;
            return (
              <li key={t.view}>
                <Link
                  href={hrefFor(t.view)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative -mb-px flex h-10 items-center gap-2 border-b-2 text-ui whitespace-nowrap outline-none transition-colors duration-(--dur-ui) ease-out focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "border-ink text-ink" : "border-transparent text-ink-muted fine:hover:text-ink",
                  )}
                >
                  {t.label}
                  <span className="tabular text-cell text-ink">{t.open}</span>
                  {t.overdue > 0 && (
                    <span className="inline-flex items-center gap-1 text-cell text-bad">
                      <CircleAlert aria-hidden className="size-4 shrink-0" />
                      <span className="tabular">{t.overdue}</span> overdue
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
        <div role="group" aria-label="Layout" className="ml-auto mb-1.5 flex h-[1.875rem] shrink-0 items-center self-center rounded-sm border border-line p-0.5 coarse:h-10">
          {(
            [
              { id: "list", label: "List", icon: LayoutList },
              { id: "board", label: "Board", icon: Columns3 },
            ] as const
          ).map((o) => {
            const Icon = o.icon;
            const on = layout === o.id;
            return (
              <Link
                key={o.id}
                href={keep({ layout: o.id === "list" ? null : o.id })}
                replace
                scroll={false}
                aria-current={on ? "true" : undefined}
                className={cn(
                  "inline-flex h-full items-center gap-1.5 rounded-xs px-2 text-cell outline-none transition-colors duration-(--dur-ui) ease-out focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "bg-slab-2 text-ink" : "text-ink-muted fine:hover:text-ink",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {o.label}
              </Link>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <div className="relative w-full sm:w-60">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
          <Input ref={searchRef} data-shortcut-search value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task" aria-label="Filter tasks by title" className="h-[1.875rem] pl-8 text-cell coarse:h-11 coarse:text-base" type="search" />
        </div>

        <div role="group" aria-label="Filter by status" className="-mx-4 flex w-[calc(100%+2rem)] items-center gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:w-auto sm:flex-wrap sm:px-0">
          {ACTION_ITEM_STATUSES.map((s) => {
            const on = statuses.includes(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => update({ status: (on ? statuses.filter((x) => x !== s) : [...statuses, s]).join(",") || null })}
                className={cn(
                  "kw-press inline-flex h-[1.875rem] shrink-0 items-center gap-2 rounded-sm border px-2.5 text-cell whitespace-nowrap outline-none transition-colors duration-(--dur-ui) ease-out focus-visible:ring-2 focus-visible:ring-ring coarse:h-11",
                  on ? "border-signal/50 bg-signal-soft font-medium text-ink" : "border-line-strong bg-slab text-ink fine:hover:bg-slab-2",
                )}
              >
                <StatusIcon status={s} />
                {STATUS_LABELS[s]}
              </button>
            );
          })}
        </div>

        <Select value={params.get("priority") ?? ANY} onValueChange={(v) => update({ priority: v })}>
          <SelectTrigger size="sm" aria-label="Filter by priority" className="min-w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any priority</SelectItem>
            {(["urgent", "high", "medium", "low"] as const).map((p) => (
              <SelectItem key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={params.get("due") ?? ANY} onValueChange={(v) => update({ due: v })}>
          <SelectTrigger size="sm" aria-label="Filter by due date" className="min-w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any due date</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
            <SelectItem value="today">Due today</SelectItem>
            <SelectItem value="week">Next 7 days</SelectItem>
            <SelectItem value="none">No due date</SelectItem>
          </SelectContent>
        </Select>

        {view !== "mine" && people.length > 0 && (
          <Select value={params.get("assignee") ?? ANY} onValueChange={(v) => update({ assignee: v })}>
            <SelectTrigger size="sm" aria-label="Filter by assignee" className="min-w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Anyone</SelectItem>
              {people.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {view !== "assigned" && teams.length > 0 && (
          <Select value={params.get("team") ?? ANY} onValueChange={(v) => update({ team: v })}>
            <SelectTrigger size="sm" aria-label="Filter by team" className="min-w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>All teams</SelectItem>
              {teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {filtered && (
          <Link href={hrefFor(view)} onClick={() => setQ("")} className="inline-flex h-[1.875rem] items-center rounded-sm px-1.5 text-cell text-ink underline-offset-[0.2em] decoration-line-strong outline-none focus-visible:ring-2 focus-visible:ring-ring fine:hover:underline">
            Clear filters
          </Link>
        )}

      </div>
      {pending && <span className="kw-saving" aria-hidden />}
      <span className="sr-only" aria-live="polite">
        {pending ? "Updating the list" : ""}
      </span>
    </div>
  );
}
